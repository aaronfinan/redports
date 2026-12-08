import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSupabaseStub, type StubCall } from "./testing/supabase-stub";

const fetchRed61Report = vi.fn();
const parseRed61Report = vi.fn();

vi.mock("@redports/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@redports/core")>();
  return {
    ...actual,
    fetchRed61Report: (...args: unknown[]) => fetchRed61Report(...args),
    parseRed61Report: (...args: unknown[]) => parseRed61Report(...args),
    encryptSecret: async () => "v1:cipher",
    decryptSecret: async () => "secret",
  };
});

const { Red61FetchError, Red61ParseError } = await import("@redports/core");
const { claimLiveFetch, createReport, fetchLiveReport, reenterRed61Password } = await import("./reports");

const SERVER_ONLY_COLUMNS = [
  "last_checked_at",
  "last_daily_check_at",
  "last_check_error",
  "last_sold_count",
  "last_snapshot",
];

const input = {
  name: "Fringe",
  shareableLink: "https://tickets.example.com/report",
  username: "box-office",
  password: "secret",
  dailyUpdateTime: "00:00",
  dailyUpdateTimeZone: "UTC",
};

beforeEach(() => {
  fetchRed61Report.mockReset().mockResolvedValue("<html></html>");
  parseRed61Report.mockReset().mockReturnValue({
    eventCount: 1,
    venueCount: 1,
    totalSoldCount: 12,
    totalGrossProfit: 340,
    performances: [],
  });
});

function userClient() {
  return createSupabaseStub((call: StubCall) => {
    if (call.table === "reports" && call.op === "select") return { data: [], error: null };
    if (call.table === "reports" && call.op === "insert") return { data: { id: "report-1" }, error: null };
    return undefined;
  });
}

describe("createReport", () => {
  it("inserts through the user client without any server-only column", async () => {
    const user = userClient();
    const admin = createSupabaseStub();

    const result = await createReport(user.client, "user-1", "key", input, { writeClient: admin.client });

    expect(result).toEqual({ ok: true, id: "report-1" });
    const insert = user.calls.find((call) => call.op === "insert");
    expect(insert).toBeDefined();
    // Step 1 saves the report with every channel off.
    expect(insert?.values).toMatchObject({ daily_updates: false, push_enabled: false, telegram_enabled: false });
    for (const column of SERVER_ONLY_COLUMNS) {
      expect(insert?.values).not.toHaveProperty(column);
    }
    expect(user.calls.some((call) => call.op === "update")).toBe(false);
  });

  it("writes the check fields through the service-role client", async () => {
    const user = userClient();
    const admin = createSupabaseStub();

    await createReport(user.client, "user-1", "key", input, { writeClient: admin.client });

    const update = admin.calls.find((call) => call.op === "update");
    expect(admin.calls.find((call) => call.op === "rpc")).toMatchObject({
      table: "record_report_added",
      values: { p_user_id: "user-1" },
    });
    expect(update?.table).toBe("reports");
    expect(update?.filters).toEqual([["id", "report-1"]]);
    const values = update?.values as Record<string, unknown>;
    expect(typeof values.last_checked_at).toBe("string");
    // Daily updates start off, so the schedule rule runs later, in the Delivery card.
    expect(values).not.toHaveProperty("last_daily_check_at");
    // No figures are stored on the server.
    expect(values).not.toHaveProperty("last_snapshot");
    expect(values).not.toHaveProperty("last_sold_count");
  });

  it("does not touch the service-role client when the insert fails", async () => {
    const user = createSupabaseStub((call) => {
      if (call.table === "reports" && call.op === "select") return { data: [], error: null };
      if (call.op === "insert") return { data: null, error: { message: "Failing row contains (secret)" } };
      return undefined;
    });
    const admin = createSupabaseStub();

    const result = await createReport(user.client, "user-1", "key", input, { writeClient: admin.client });

    // The raw database message can echo row contents, so it is never shown.
    expect(result).toEqual({ ok: false, error: "Couldn't save the report. Try again in a moment." });
    expect(admin.calls).toHaveLength(0);
  });

  it("stops before contacting Red61 when the account is at its report limit", async () => {
    const user = createSupabaseStub((call) => {
      if (call.table === "reports" && call.op === "select") {
        return { data: Array.from({ length: 10 }, () => ({ is_active: true })), error: null };
      }
      return undefined;
    });
    const admin = createSupabaseStub();

    const result = await createReport(user.client, "user-1", "key", input, { writeClient: admin.client });

    expect(result).toEqual({
      ok: false,
      limitExceeded: true,
      error: "Limit of 10 reports reached. Need more? Get in touch.",
    });
    expect(fetchRed61Report).not.toHaveBeenCalled();
    expect(user.calls.some((call) => call.op === "insert")).toBe(false);
    expect(admin.calls).toHaveLength(0);
  });

  it("counts paused reports and honours an admin override", async () => {
    const user = createSupabaseStub((call) => {
      if (call.table === "reports" && call.op === "select") {
        return { data: Array.from({ length: 10 }, (_, i) => ({ is_active: i % 2 === 0 })), error: null };
      }
      if (call.table === "account_overrides") return { data: { max_reports: 25 }, error: null };
      if (call.op === "insert") return { data: { id: "report-11" }, error: null };
      return undefined;
    });
    const admin = createSupabaseStub();

    const result = await createReport(user.client, "user-1", "key", input, { writeClient: admin.client });
    expect(result.ok).toBe(true);
  });

  it("maps the database cap (a create racing another) to the friendly message", async () => {
    const user = createSupabaseStub((call) => {
      if (call.table === "reports" && call.op === "select") {
        return { data: Array.from({ length: 9 }, () => ({ is_active: true })), error: null };
      }
      if (call.op === "insert") {
        return { data: null, error: { message: "Report limit reached", hint: "report_limit", code: "P0001" } };
      }
      return undefined;
    });
    const admin = createSupabaseStub();

    const result = await createReport(user.client, "user-1", "key", input, { writeClient: admin.client });
    expect(result).toEqual({
      ok: false,
      limitExceeded: true,
      error: "Limit of 10 reports reached. Need more? Get in touch.",
    });
    expect(admin.calls).toHaveLength(0);
  });
});

const liveSource = {
  id: "report-1",
  shareable_link: "https://tickets.example.com/report",
  red61_username: "box-office",
  red61_password_encrypted: "v1:cipher",
};

const FIXED_NOW = () => new Date("2026-12-08T12:00:00.000Z");

describe("fetchLiveReport", () => {
  beforeEach(() => {
    parseRed61Report.mockReturnValue({
      eventCount: 2,
      venueCount: 3,
      totalSoldCount: 4321,
      totalGrossProfit: 98765.43,
      performances: [{ eventTitle: "Show", date: "", sessionTitle: "", status: "", soldCount: 4321, grossProfit: 98765.43 }],
    });
  });

  it("returns the figures and writes only counts, currency and the cleared error", async () => {
    const user = createSupabaseStub();
    const admin = createSupabaseStub();

    const result = await fetchLiveReport(user.client, "key", liveSource, { writeClient: admin.client, now: FIXED_NOW });

    expect(result).toMatchObject({
      ok: true,
      snapshot: { fetchedAt: "2026-12-08T12:00:00.000Z", totalSoldCount: 4321, eventCount: 2, venueCount: 3 },
    });
    expect(user.calls.some((call) => call.op !== "select")).toBe(false);
    const updates = admin.calls.filter((call) => call.op === "update");
    expect(updates).toHaveLength(1);
    expect(updates[0]?.filters).toEqual([["id", "report-1"]]);
    expect(Object.keys(updates[0]?.values as object).sort()).toEqual(
      ["currency_code", "currency_symbol", "last_check_error", "num_events", "num_venues"].sort(),
    );
    expect(JSON.stringify(admin.calls)).not.toContain("4321");
  });

  it("marks the credentials invalid on a Red61 401 or 403", async () => {
    for (const status of [401, 403]) {
      fetchRed61Report.mockRejectedValueOnce(new Red61FetchError("Unauthorized", status));
      const admin = createSupabaseStub();
      const result = await fetchLiveReport(createSupabaseStub().client, "key", liveSource, {
        writeClient: admin.client,
        now: FIXED_NOW,
      });
      expect(result).toMatchObject({ ok: false, reason: "credentials" });
      expect(admin.calls[0]?.values).toEqual({
        last_check_error: "Red61 rejected the username or password.",
        credentials_invalid_at: "2026-12-08T12:00:00.000Z",
      });
    }
  });

  it("records other failures without touching the credentials flag", async () => {
    fetchRed61Report.mockRejectedValueOnce(new Red61FetchError("Bad gateway", 502));
    const admin = createSupabaseStub();
    const unreachable = await fetchLiveReport(createSupabaseStub().client, "key", liveSource, { writeClient: admin.client });
    expect(unreachable).toMatchObject({ ok: false, reason: "unreachable" });
    expect(admin.calls[0]?.values).toEqual({ last_check_error: "Couldn't reach Red61." });

    parseRed61Report.mockImplementationOnce(() => {
      throw new Red61ParseError("nope");
    });
    const parseAdmin = createSupabaseStub();
    const parse = await fetchLiveReport(createSupabaseStub().client, "key", liveSource, { writeClient: parseAdmin.client });
    expect(parse).toMatchObject({ ok: false, reason: "parse" });
    expect(parseAdmin.calls[0]?.values).not.toHaveProperty("credentials_invalid_at");
  });

  it("never logs figures", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await fetchLiveReport(createSupabaseStub().client, "key", liveSource, {
      writeClient: createSupabaseStub(() => ({ data: null, error: { message: "Failing row contains 4321" } })).client,
    });
    const logged = JSON.stringify([...log.mock.calls, ...error.mock.calls]);
    expect(logged).not.toContain("4321");
    expect(logged).not.toContain("98765");
    log.mockRestore();
    error.mockRestore();
  });
});

describe("claimLiveFetch", () => {
  it("claims through the claim_live_fetch RPC", async () => {
    const admin = createSupabaseStub(() => ({ data: 0, error: null }));
    expect(await claimLiveFetch(admin.client, "report-1")).toEqual({ ok: true });
    expect(admin.calls[0]).toMatchObject({
      op: "rpc",
      table: "claim_live_fetch",
      values: { p_report_id: "report-1", p_min_interval_seconds: 20 },
    });
  });

  it("returns the wait when the slot is taken", async () => {
    const admin = createSupabaseStub(() => ({ data: 13, error: null }));
    expect(await claimLiveFetch(admin.client, "report-1")).toEqual({ ok: false, retryAfterSeconds: 13 });
  });

  it("reports a missing report", async () => {
    const admin = createSupabaseStub(() => ({ data: null, error: null }));
    expect(await claimLiveFetch(admin.client, "report-1")).toEqual({ ok: false, notFound: true });
  });

  it("fails closed when the claim errors", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const admin = createSupabaseStub(() => ({ data: null, error: { message: "boom" } }));
    expect(await claimLiveFetch(admin.client, "report-1")).toEqual({ ok: false, retryAfterSeconds: 20 });
    error.mockRestore();
  });
});

describe("reenterRed61Password", () => {
  const owned = () =>
    createSupabaseStub((call) => {
      if (call.table === "reports" && call.op === "select") {
        return {
          data: { id: "report-1", shareable_link: liveSource.shareable_link, red61_username: "box-office" },
          error: null,
        };
      }
      return undefined;
    });

  it("checks the password with Red61 once, then saves it through the admin client", async () => {
    const user = owned();
    const admin = createSupabaseStub((call) => (call.op === "rpc" ? { data: 0, error: null } : undefined));

    const result = await reenterRed61Password(user.client, "key", {
      reportId: "report-1",
      userId: "user-1",
      password: "new-secret",
      admin: admin.client,
      now: FIXED_NOW,
    });

    expect(result).toMatchObject({ ok: true, snapshot: { fetchedAt: "2026-12-08T12:00:00.000Z" } });
    expect(fetchRed61Report).toHaveBeenCalledTimes(1);
    expect(fetchRed61Report).toHaveBeenCalledWith(liveSource.shareable_link, "box-office", "new-secret");
    expect(user.calls.find((call) => call.table === "reports")?.filters).toEqual([
      ["id", "report-1"],
      ["user_id", "user-1"],
    ]);
    const update = admin.calls.find((call) => call.op === "update");
    expect(update?.values).toMatchObject({
      red61_password_encrypted: "v1:cipher",
      credentials_invalid_at: null,
      last_check_error: null,
    });
    expect(update?.values).not.toHaveProperty("last_snapshot");
    expect(user.calls.some((call) => call.op === "update")).toBe(false);
  });

  it("keeps the old state when Red61 rejects the new password", async () => {
    fetchRed61Report.mockRejectedValueOnce(new Red61FetchError("Unauthorized", 401));
    const admin = createSupabaseStub((call) => (call.op === "rpc" ? { data: 0, error: null } : undefined));
    const result = await reenterRed61Password(owned().client, "key", {
      reportId: "report-1",
      userId: "user-1",
      password: "wrong",
      admin: admin.client,
    });
    expect(result).toEqual({ ok: false, status: 400, error: "Red61 rejected that password. Check it and try again." });
    expect(admin.calls.some((call) => call.op === "update")).toBe(false);
  });

  it("doesn't contact Red61 inside the 20-second limit", async () => {
    const admin = createSupabaseStub((call) => (call.op === "rpc" ? { data: 9, error: null } : undefined));
    const result = await reenterRed61Password(owned().client, "key", {
      reportId: "report-1",
      userId: "user-1",
      password: "new-secret",
      admin: admin.client,
    });
    expect(result).toMatchObject({ ok: false, status: 429 });
    expect(fetchRed61Report).not.toHaveBeenCalled();
  });

  it("returns 404 for someone else's report", async () => {
    const admin = createSupabaseStub();
    const result = await reenterRed61Password(createSupabaseStub().client, "key", {
      reportId: "report-1",
      userId: "user-2",
      password: "x",
      admin: admin.client,
    });
    expect(result).toMatchObject({ ok: false, status: 404 });
    expect(admin.calls).toHaveLength(0);
  });
});
