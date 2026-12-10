import { describe, expect, it, vi } from "vitest";
import {
  channelReadyForReport,
  parseDeliveryForm,
  reportAddedChannelsSent,
  saveDeliverySettings,
  saveShareDeliverySettings,
  type DeliverySettings,
} from "./delivery";
import { createSupabaseStub, type StubCall, type StubResult } from "./testing/supabase-stub";

const USER_ID = "user-1";
const REPORT_ID = "report-1";

function form(entries: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) data.set(key, value);
  return data;
}

interface Saved {
  is_active?: boolean;
  push_enabled?: boolean;
  telegram_enabled?: boolean;
  daily_updates?: boolean;
  daily_update_time?: string;
  daily_update_timezone?: string;
}

function setup(options: {
  saved?: Saved;
  telegramLinked?: boolean;
  pushDeviceCount?: number;
  logRows?: Array<{ channel: string | null; summary: string | null; metadata: unknown }>;
  logError?: boolean;
  saveError?: boolean;
  /** claim_report_added result per channel (default: claimed). */
  claims?: Partial<Record<"push" | "telegram", boolean>>;
}) {
  const saved = {
    id: REPORT_ID,
    is_active: true,
    push_enabled: false,
    telegram_enabled: false,
    daily_updates: false,
    daily_update_time: "09:00",
    daily_update_timezone: "UTC",
    ...options.saved,
  };
  const user = createSupabaseStub((call: StubCall): StubResult | undefined => {
    if (call.table === "reports" && call.op === "select") return { data: saved, error: null };
    if (call.table === "reports" && call.op === "update") {
      return { data: null, error: options.saveError ? { message: "nope", code: "42501" } : null };
    }
    if (call.table === "profiles") {
      return { data: { telegram_linked_at: options.telegramLinked ? "2026-12-01T00:00:00Z" : null }, error: null };
    }
    if (call.table === "push_subscriptions") return { data: null, error: null, count: options.pushDeviceCount ?? 0 };
    return undefined;
  });
  const admin = createSupabaseStub((call: StubCall): StubResult | undefined => {
    if (call.table === "message_log") {
      return options.logError
        ? { data: null, error: { message: "down", code: "500" } }
        : { data: options.logRows ?? [], error: null };
    }
    if (call.op === "rpc" && call.table === "claim_report_added") {
      const channel = (call.values as { p_channel: "push" | "telegram" }).p_channel;
      return { data: options.claims?.[channel] ?? true, error: null };
    }
    return undefined;
  });
  const queue = { send: vi.fn(async () => undefined) };
  return {
    user,
    admin,
    queue,
    context: (now = new Date("2026-12-08T08:00:00Z")) => ({
      userClient: user.client,
      admin: admin.client,
      queue,
      userId: USER_ID,
      reportId: REPORT_ID,
      now,
    }),
  };
}

const settings = (overrides: Partial<DeliverySettings> = {}): DeliverySettings => ({
  pushEnabled: false,
  telegramEnabled: false,
  dailyUpdates: false,
  schedule: { time: "09:00", timeZone: "UTC" },
  mode: "every_day",
  ...overrides,
});

describe("parseDeliveryForm", () => {
  it("reads channels, schedule and mode", () => {
    const parsed = parseDeliveryForm(
      form({
        pushEnabled: "on",
        dailyUpdates: "on",
        dailyUpdateTime: "18:30",
        dailyUpdateTimezone: "Europe/London",
        dailyUpdateMode: "on_change",
      }),
    );
    expect(parsed).toEqual({
      ok: true,
      settings: {
        pushEnabled: true,
        telegramEnabled: false,
        dailyUpdates: true,
        schedule: { time: "18:30", timeZone: "Europe/London" },
        mode: "on_change",
      },
    });
  });

  it("forces the daily update off when no channel is on", () => {
    const parsed = parseDeliveryForm(form({ dailyUpdates: "on" }));
    expect(parsed.ok && parsed.settings.dailyUpdates).toBe(false);
    expect(parsed.ok && parsed.settings.schedule).toBeNull();
  });

  it("needs a valid schedule when the daily update is on", () => {
    expect(parseDeliveryForm(form({ telegramEnabled: "on", dailyUpdates: "on" })).ok).toBe(false);
    expect(
      parseDeliveryForm(
        form({ telegramEnabled: "on", dailyUpdates: "on", dailyUpdateTime: "25:00", dailyUpdateTimezone: "UTC" }),
      ).ok,
    ).toBe(false);
  });

  it("ignores an unknown send mode", () => {
    const parsed = parseDeliveryForm(form({ pushEnabled: "on", dailyUpdateMode: "hourly" }));
    expect(parsed.ok && parsed.settings.mode).toBeNull();
  });
});

describe("saveDeliverySettings", () => {
  it("writes the flags, schedule and mode through the user client only", async () => {
    const t = setup({ pushDeviceCount: 1 });
    const result = await saveDeliverySettings(
      t.context(),
      settings({ pushEnabled: true, dailyUpdates: true, mode: "on_change" }),
    );
    expect(result.ok).toBe(true);
    const update = t.user.calls.find((call) => call.table === "reports" && call.op === "update");
    expect(update?.values).toEqual({
      push_enabled: true,
      telegram_enabled: false,
      daily_updates: true,
      daily_update_time: "09:00",
      daily_update_timezone: "UTC",
      daily_update_mode: "on_change",
    });
    expect(update?.filters).toEqual([
      ["id", REPORT_ID],
      ["user_id", USER_ID],
    ]);
    // Before 09:00: nothing for the service-role client to mark.
    expect(t.admin.calls.some((call) => call.table === "reports")).toBe(false);
  });

  it("marks today done through the admin client when turned on after the send time", async () => {
    const t = setup({ telegramLinked: true });
    const now = new Date("2026-12-08T10:00:00Z");
    const result = await saveDeliverySettings(
      t.context(now),
      settings({ telegramEnabled: true, dailyUpdates: true }),
    );
    expect(result.ok && result.skippedToday).toBe(true);
    const mark = t.admin.calls.find((call) => call.table === "reports" && call.op === "update");
    expect(mark?.values).toEqual({ last_daily_check_at: now.toISOString(), daily_completed_at: now.toISOString() });
    expect(mark?.filters).toEqual([["id", REPORT_ID]]);
    // Server-only columns never go through the user client.
    const userUpdate = t.user.calls.find((call) => call.table === "reports" && call.op === "update");
    expect(userUpdate?.values).not.toHaveProperty("last_daily_check_at");
  });

  it("does not mark today done before the send time", async () => {
    const t = setup({});
    const result = await saveDeliverySettings(
      t.context(new Date("2026-12-08T08:59:00Z")),
      settings({ telegramEnabled: true, dailyUpdates: true }),
    );
    expect(result.ok && result.skippedToday).toBe(false);
    expect(t.admin.calls.some((call) => call.table === "reports")).toBe(false);
  });

  it("leaves the schedule alone when the daily update was already on", async () => {
    const t = setup({ saved: { telegram_enabled: true, daily_updates: true } });
    const result = await saveDeliverySettings(
      t.context(new Date("2026-12-08T10:00:00Z")),
      settings({ telegramEnabled: true, dailyUpdates: true }),
    );
    expect(result.ok && result.skippedToday).toBe(false);
    expect(t.admin.calls.some((call) => call.table === "reports")).toBe(false);
  });

  it("queues the report-added message for a newly enabled, deliverable channel", async () => {
    const t = setup({ pushDeviceCount: 2, telegramLinked: true });
    const result = await saveDeliverySettings(t.context(), settings({ pushEnabled: true, telegramEnabled: true }));
    expect(result.ok && result.newlyEnabled).toEqual(["push", "telegram"]);
    expect(result.ok && result.reportAddedQueued).toEqual(["push", "telegram"]);
    expect(t.queue.send).toHaveBeenCalledWith({
      kind: "report_added",
      userId: USER_ID,
      reportId: REPORT_ID,
      channels: ["push", "telegram"],
    });
  });

  it("does not queue for a channel that was already on", async () => {
    const t = setup({ saved: { telegram_enabled: true }, telegramLinked: true });
    const result = await saveDeliverySettings(t.context(), settings({ telegramEnabled: true }));
    expect(result.ok && result.newlyEnabled).toEqual([]);
    expect(t.queue.send).not.toHaveBeenCalled();
  });

  it("queues only the channels it could claim", async () => {
    const t = setup({ pushDeviceCount: 1, telegramLinked: true, claims: { push: false } });
    const result = await saveDeliverySettings(t.context(), settings({ pushEnabled: true, telegramEnabled: true }));
    expect(result.ok && result.reportAddedQueued).toEqual(["telegram"]);
    expect(t.queue.send).toHaveBeenCalledWith(expect.objectContaining({ channels: ["telegram"] }));
  });

  it("does not queue again when the channel already had the message", async () => {
    const t = setup({
      pushDeviceCount: 1,
      logRows: [{ channel: "push", summary: "report_added", metadata: { channels: { push: { sent: 1 } } } }],
    });
    const result = await saveDeliverySettings(t.context(), settings({ pushEnabled: true }));
    expect(result.ok && result.newlyEnabled).toEqual(["push"]);
    expect(result.ok && result.reportAddedQueued).toEqual([]);
    expect(t.queue.send).not.toHaveBeenCalled();
  });

  it("waits for a device or a Telegram link before queueing", async () => {
    const t = setup({ pushDeviceCount: 0, telegramLinked: false });
    const result = await saveDeliverySettings(t.context(), settings({ pushEnabled: true, telegramEnabled: true }));
    expect(result.ok && result.reportAddedQueued).toEqual([]);
    expect(t.queue.send).not.toHaveBeenCalled();
  });

  it("refuses a paused report", async () => {
    const t = setup({ saved: { is_active: false } });
    const result = await saveDeliverySettings(t.context(), settings({ pushEnabled: true }));
    expect(result).toEqual({ ok: false, status: 400, error: "This report is paused. Activate it to change its updates." });
    expect(t.user.calls.some((call) => call.op === "update")).toBe(false);
  });

  it("reports a failed save without the database message", async () => {
    const t = setup({ saveError: true });
    const result = await saveDeliverySettings(t.context(), settings({ pushEnabled: true }));
    expect(result).toEqual({ ok: false, status: 400, error: "Couldn't save. Try again." });
    expect(t.queue.send).not.toHaveBeenCalled();
  });
});

describe("reportAddedChannelsSent", () => {
  it("reads channels from metadata, and Telegram from older rows", async () => {
    const t = setup({
      logRows: [
        { channel: "push", summary: "report_added", metadata: { channels: { push: {} } } },
        { channel: "telegram", summary: "Report added", metadata: { kind: "report_added" } },
      ],
    });
    expect([...(await reportAddedChannelsSent(t.admin.client, REPORT_ID))].sort()).toEqual(["push", "telegram"]);
  });

  it("assumes both went when the log can't be read", async () => {
    const t = setup({ logError: true });
    expect((await reportAddedChannelsSent(t.admin.client, REPORT_ID)).size).toBe(2);
  });
});

describe("channelReadyForReport", () => {
  it("sends once Telegram is linked for a report that has it on", async () => {
    const t = setup({ saved: { telegram_enabled: true }, telegramLinked: true });
    expect(await channelReadyForReport(t.context(), "telegram")).toEqual({ ok: true, queued: true });
    expect(t.queue.send).toHaveBeenCalledWith(expect.objectContaining({ channels: ["telegram"] }));
  });

  it("claims each channel before queueing, so repeated calls queue once", async () => {
    const t = setup({ saved: { telegram_enabled: true }, telegramLinked: true, claims: { telegram: false } });
    expect(await channelReadyForReport(t.context(), "telegram")).toEqual({ ok: true, queued: false });
    expect(t.admin.calls.find((call) => call.table === "claim_report_added")).toMatchObject({
      op: "rpc",
      values: { p_report_id: REPORT_ID, p_channel: "telegram", p_min_interval_seconds: 60 },
    });
    expect(t.queue.send).not.toHaveBeenCalled();
  });

  it("fails closed when the claim errors", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const t = setup({ saved: { telegram_enabled: true }, telegramLinked: true });
    const admin = createSupabaseStub((call) =>
      call.op === "rpc" ? { data: null, error: { message: "down", code: "500" } } : { data: [], error: null },
    );
    const result = await channelReadyForReport({ ...t.context(), admin: admin.client }, "telegram");
    expect(result).toEqual({ ok: true, queued: false });
    expect(t.queue.send).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("does nothing for a channel the report has off", async () => {
    const t = setup({ saved: { push_enabled: false }, pushDeviceCount: 1 });
    expect(await channelReadyForReport(t.context(), "push")).toEqual({ ok: true, queued: false });
    expect(t.queue.send).not.toHaveBeenCalled();
  });
});

describe("saveShareDeliverySettings", () => {
  const settings = (overrides: Partial<DeliverySettings> = {}): DeliverySettings => ({
    pushEnabled: true,
    telegramEnabled: false,
    dailyUpdates: true,
    schedule: { time: "23:45", timeZone: "UTC" },
    mode: "on_change",
    ...overrides,
  });

  function setupShare(options: { share?: Record<string, unknown> | null; savedRows?: unknown[] } = {}) {
    const share =
      options.share === null
        ? null
        : {
            id: REPORT_ID,
            is_active: true,
            push_enabled: false,
            telegram_enabled: false,
            daily_updates: false,
            daily_update_time: "06:00:00",
            daily_update_timezone: "UTC",
            ...options.share,
          };
    const user = createSupabaseStub((call: StubCall): StubResult | undefined => {
      if (call.table === "report_shares" && call.op === "update") {
        return { data: options.savedRows ?? [{ report_id: REPORT_ID }], error: null };
      }
      if (call.table === "profiles") return { data: { telegram_linked_at: null }, error: null };
      if (call.table === "push_subscriptions") return { data: null, error: null, count: 1 };
      return undefined;
    });
    const admin = createSupabaseStub((call: StubCall): StubResult | undefined => {
      if (call.op === "rpc") return { data: share ? [share] : [], error: null };
      return undefined;
    });
    return {
      user,
      admin,
      context: { userClient: user.client, admin: admin.client, queue: undefined, userId: USER_ID, reportId: REPORT_ID },
    };
  }

  it("saves the recipient's own settings on their share, with their client", async () => {
    const { user, admin, context } = setupShare();
    const result = await saveShareDeliverySettings(
      { ...context, now: new Date("2026-12-10T08:00:00Z") },
      settings(),
    );
    expect(result).toMatchObject({ ok: true, pushEnabled: true, dailyUpdates: true, reportAddedQueued: [], skippedToday: false });
    expect(admin.calls[0]).toMatchObject({
      op: "rpc",
      table: "list_shared_reports",
      values: { p_user_id: USER_ID, p_report_id: REPORT_ID },
    });
    const save = user.calls.find((call) => call.table === "report_shares" && call.op === "update");
    expect(save?.filters).toEqual([
      ["report_id", REPORT_ID],
      ["user_id", USER_ID],
    ]);
    expect(save?.values).toEqual({
      push_enabled: true,
      telegram_enabled: false,
      daily_updates: true,
      daily_update_time: "23:45",
      daily_update_timezone: "UTC",
      daily_update_mode: "on_change",
    });
    expect(user.calls.some((call) => call.table === "reports")).toBe(false);
  });

  it("marks today done when daily updates go on after today's time", async () => {
    const { admin, context } = setupShare();
    const result = await saveShareDeliverySettings(
      { ...context, now: new Date("2026-12-10T08:00:00Z") },
      settings({ schedule: { time: "07:00", timeZone: "UTC" } }),
    );
    expect(result).toMatchObject({ ok: true, skippedToday: true });
    const done = admin.calls.find((call) => call.table === "report_shares" && call.op === "update");
    expect(done?.values).toMatchObject({ daily_completed_at: "2026-12-10T08:00:00.000Z" });
  });

  it("refuses a report that isn't shared with them, or is paused", async () => {
    expect(await saveShareDeliverySettings(setupShare({ share: null }).context, settings())).toMatchObject({
      ok: false,
      status: 404,
    });
    expect(await saveShareDeliverySettings(setupShare({ share: { is_active: false } }).context, settings())).toEqual({
      ok: false,
      status: 400,
      error: "Paused by the owner. Updates can be changed once it's activated.",
    });
  });

  it("fails when no row was saved", async () => {
    const { context } = setupShare({ savedRows: [] });
    expect(await saveShareDeliverySettings(context, settings())).toMatchObject({ ok: false, status: 400 });
  });
});

describe("connected messages for a shared report", () => {
  const share = {
    id: REPORT_ID,
    is_active: true,
    push_enabled: false,
    telegram_enabled: true,
    daily_updates: false,
    daily_update_time: "06:00:00",
    daily_update_timezone: "UTC",
  };

  function sharedSetup(options: { share?: Record<string, unknown>; logRows?: unknown[] } = {}) {
    const user = createSupabaseStub((call: StubCall): StubResult | undefined => {
      if (call.table === "reports") return { data: null, error: null };
      if (call.table === "report_shares" && call.op === "update") return { data: [{ report_id: REPORT_ID }], error: null };
      if (call.table === "profiles") return { data: { telegram_linked_at: "2026-12-01T00:00:00Z" }, error: null };
      if (call.table === "push_subscriptions") return { data: null, error: null, count: 1 };
      return undefined;
    });
    const admin = createSupabaseStub((call: StubCall): StubResult | undefined => {
      if (call.op === "rpc" && call.table === "list_shared_reports") return { data: [{ ...share, ...options.share }], error: null };
      if (call.op === "rpc" && call.table === "claim_share_report_added") return { data: true, error: null };
      if (call.table === "message_log") return { data: options.logRows ?? [], error: null };
      return undefined;
    });
    const queue = { send: vi.fn(async () => undefined) };
    const context = { userClient: user.client, admin: admin.client, queue, userId: USER_ID, reportId: REPORT_ID };
    return { user, admin, queue, context };
  }

  it("queues the recipient's message when they switch a channel on, with their own claim and log", async () => {
    const t = sharedSetup({ share: { telegram_enabled: false } });
    const result = await saveShareDeliverySettings(
      { ...t.context, now: new Date("2026-12-10T05:00:00Z") },
      { pushEnabled: false, telegramEnabled: true, dailyUpdates: false, schedule: null, mode: null },
    );
    expect(result).toMatchObject({ ok: true, reportAddedQueued: ["telegram"] });
    expect(t.admin.calls.find((call) => call.table === "message_log")?.filters).toContainEqual(["user_id", USER_ID]);
    expect(t.admin.calls.find((call) => call.table === "claim_share_report_added")?.values).toEqual({
      p_report_id: REPORT_ID,
      p_user_id: USER_ID,
      p_channel: "telegram",
      p_min_interval_seconds: 60,
    });
    expect(t.admin.calls.some((call) => call.table === "claim_report_added")).toBe(false);
    expect(t.queue.send).toHaveBeenCalledWith({
      kind: "report_added",
      userId: USER_ID,
      reportId: REPORT_ID,
      channels: ["telegram"],
    });
  });

  it("doesn't send it twice to the same recipient", async () => {
    const t = sharedSetup({
      share: { telegram_enabled: false },
      logRows: [{ channel: "telegram", summary: "report_added", metadata: { channels: { telegram: { ok: true } } } }],
    });
    const result = await saveShareDeliverySettings(t.context, {
      pushEnabled: false,
      telegramEnabled: true,
      dailyUpdates: false,
      schedule: null,
      mode: null,
    });
    expect(result).toMatchObject({ ok: true, reportAddedQueued: [] });
    expect(t.queue.send).not.toHaveBeenCalled();
  });

  it("channel-ready falls back to the recipient's share", async () => {
    const t = sharedSetup();
    expect(await channelReadyForReport(t.context, "telegram")).toEqual({ ok: true, queued: true });
    expect(t.admin.calls[0]).toMatchObject({ table: "list_shared_reports", values: { p_user_id: USER_ID, p_report_id: REPORT_ID } });
    expect(t.queue.send).toHaveBeenCalled();
  });

  it("channel-ready still says not found when the report isn't shared either", async () => {
    const t = sharedSetup();
    const admin = createSupabaseStub(() => ({ data: [], error: null }));
    expect(await channelReadyForReport({ ...t.context, admin: admin.client }, "telegram")).toMatchObject({
      ok: false,
      status: 404,
    });
  });
});
