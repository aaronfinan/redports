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
    decryptSecret: async () => "secret",
  };
});

const { Red61FetchError } = await import("@redports/core");
const { handleLiveReportRequest } = await import("./live-endpoint");

const REPORT_ID = "0b6f1d8e-3c2a-4b7e-9f10-1234567890ab";

const ownedReport = {
  id: REPORT_ID,
  shareable_link: "https://tickets.example.com/report",
  red61_username: "box-office",
  red61_password_encrypted: "v1:cipher",
  is_active: true,
  currency_code: "GBP",
  currency_symbol: "£",
  credentials_invalid_at: null as string | null,
};

function request(headers: Record<string, string> = {}, body = "{}") {
  return new Request(`https://redports.app/api/reports/${REPORT_ID}/live`, {
    method: "POST",
    headers: { "sec-fetch-site": "same-origin", "content-type": "application/json", ...headers },
    body,
  });
}

function userClientFor(row: typeof ownedReport | null) {
  return createSupabaseStub((call: StubCall) => {
    if (call.table === "reports" && call.op === "select") return { data: row, error: null };
    return undefined;
  });
}

function adminWith(claim: number | null) {
  return createSupabaseStub((call) => (call.op === "rpc" ? { data: claim, error: null } : undefined));
}

async function run(options: {
  row?: typeof ownedReport | null;
  claim?: number | null;
  userId?: string | null;
  req?: Request;
}) {
  const user = userClientFor(options.row === undefined ? ownedReport : options.row);
  const admin = adminWith(options.claim === undefined ? 0 : options.claim);
  const getAdmin = vi.fn(() => ({ admin: admin.client, credentialEncryptionKey: "key" }));
  const response = await handleLiveReportRequest({
    request: options.req ?? request(),
    reportId: REPORT_ID,
    userId: options.userId === undefined ? "user-1" : options.userId,
    userClient: user.client,
    getAdmin,
  });
  return { response, user, admin, getAdmin, body: await response.json() };
}

beforeEach(() => {
  fetchRed61Report.mockReset().mockResolvedValue("<html></html>");
  parseRed61Report.mockReset().mockReturnValue({
    eventCount: 1,
    venueCount: 2,
    totalSoldCount: 98321,
    totalGrossProfit: 76543.5,
    performances: [],
  });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("POST /api/reports/[id]/live", () => {
  it("returns live figures with no-store headers", async () => {
    const { response, body } = await run({});
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store, private");
    expect(response.headers.get("vary")).toBe("Cookie");
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
    expect(body).toMatchObject({ totalSoldCount: 98321, totalGrossProfit: 76543.5, eventCount: 1, venueCount: 2 });
    expect(typeof body.fetchedAt).toBe("string");
  });

  it("loads the report through the user's client, scoped to the owner", async () => {
    const { user } = await run({});
    const load = user.calls.find((call) => call.table === "reports");
    expect(load?.filters).toEqual([
      ["id", REPORT_ID],
      ["user_id", "user-1"],
    ]);
  });

  it("returns 404 for a report the user doesn't own, without touching the admin client", async () => {
    const { response, getAdmin } = await run({ row: null });
    expect(response.status).toBe(404);
    expect(getAdmin).not.toHaveBeenCalled();
    expect(fetchRed61Report).not.toHaveBeenCalled();
  });

  it("returns 409 for a paused report and doesn't fetch", async () => {
    const { response, body, getAdmin } = await run({ row: { ...ownedReport, is_active: false } });
    expect(response.status).toBe(409);
    expect(body.paused).toBe(true);
    expect(getAdmin).not.toHaveBeenCalled();
    expect(fetchRed61Report).not.toHaveBeenCalled();
  });

  it("returns 409 when Red61 rejected the password before, without contacting Red61", async () => {
    const { response, body, getAdmin } = await run({
      row: { ...ownedReport, credentials_invalid_at: "2026-12-07T10:00:00Z" },
    });
    expect(response.status).toBe(409);
    expect(body.credentialsInvalid).toBe(true);
    expect(getAdmin).not.toHaveBeenCalled();
    expect(fetchRed61Report).not.toHaveBeenCalled();
  });

  it("returns 429 with Retry-After inside the 20-second limit", async () => {
    const { response, body, admin } = await run({ claim: 12 });
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("12");
    expect(response.headers.get("cache-control")).toBe("no-store, private");
    expect(body).toMatchObject({ rateLimited: true, retryAfter: 12 });
    expect(admin.calls.map((call) => call.op)).toEqual(["rpc"]);
    expect(fetchRed61Report).not.toHaveBeenCalled();
  });

  it("writes only through the admin client, and never figures", async () => {
    const { user, admin } = await run({});
    expect(user.calls.every((call) => call.op === "select")).toBe(true);
    expect(admin.calls[0]).toMatchObject({ op: "rpc", table: "claim_live_fetch" });
    const writes = admin.calls.filter((call) => call.op === "update");
    expect(writes).toHaveLength(1);
    const written = JSON.stringify(writes);
    expect(written).not.toContain("98321");
    expect(written).not.toContain("76543");
    expect(written).not.toContain("last_snapshot");
    expect(written).not.toContain("last_sold_count");
  });

  it("flags the credentials and returns 409 when Red61 answers 401", async () => {
    fetchRed61Report.mockRejectedValueOnce(new Red61FetchError("Unauthorized", 401));
    const { response, body, admin } = await run({});
    expect(response.status).toBe(409);
    expect(body.credentialsInvalid).toBe(true);
    const update = admin.calls.find((call) => call.op === "update");
    expect(update?.values).toHaveProperty("credentials_invalid_at");
  });

  it("returns 502 with a plain message when Red61 can't be reached, with no cached fallback", async () => {
    fetchRed61Report.mockRejectedValueOnce(new Red61FetchError("Timeout", 504));
    const { response, body } = await run({});
    expect(response.status).toBe(502);
    expect(body).toEqual({ error: "Couldn't reach Red61 just now. Try again in a minute." });
  });

  it("rejects cross-site requests and non-JSON bodies", async () => {
    const crossSite = await run({ req: request({ "sec-fetch-site": "cross-site" }) });
    expect(crossSite.response.status).toBe(403);
    const form = await run({ req: request({ "content-type": "application/x-www-form-urlencoded" }, "a=1") });
    expect(form.response.status).toBe(415);
    expect(fetchRed61Report).not.toHaveBeenCalled();
  });

  it("requires a signed-in user", async () => {
    const { response } = await run({ userId: null });
    expect(response.status).toBe(401);
  });

  it("never logs figures", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    fetchRed61Report.mockRejectedValueOnce(new Red61FetchError("Timeout", 504));
    await run({});
    await run({});
    const logged = JSON.stringify([...log.mock.calls, ...vi.mocked(console.error).mock.calls]);
    expect(logged).not.toContain("98321");
    expect(logged).not.toContain("76543");
  });
});
