import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { base64UrlEncode, dailyFingerprint, Red61FetchError, type PushResult } from "@redports/core";
import type { Env } from "../src/env";
import { dailyGroupFromMessage, loadCurrencyOverrides, processReport, processReportGroup, processSharedReport } from "../src/process-report";
import { createSupabaseStub, type RecordedCall, type TableResult } from "./supabase-stub";

const fetchRed61Report = vi.fn();
const decryptSecret = vi.fn();
const parseRed61Report = vi.fn();

vi.mock("@redports/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@redports/core")>();
  return {
    ...actual,
    fetchRed61Report: (...args: unknown[]) => fetchRed61Report(...args),
    decryptSecret: (...args: unknown[]) => decryptSecret(...args),
    parseRed61Report: (...args: unknown[]) => parseRed61Report(...args),
  };
});

const CLAIM = "2026-12-08T06:00:00.123456+00:00";
const FINGERPRINT_KEY = "test-fingerprint-key-0123456789abcdef";
let env: Env;

beforeAll(async () => {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"])) as CryptoKeyPair;
  env = {
    CRED_ENCRYPTION_KEY: "test-key",
    TELEGRAM_BOT_TOKEN: "bot",
    SITE_URL: "https://redports.app",
    VAPID_PUBLIC_KEY: base64UrlEncode(new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer)),
    VAPID_PRIVATE_KEY: (await crypto.subtle.exportKey("jwk", pair.privateKey)).d!,
    VAPID_SUBJECT: "mailto:support@redports.app",
    FINGERPRINT_KEY,
  } as unknown as Env;
});

const REAL_KEY = "MDEyMzQ1Njc4OTAxMjM0NTY3ODkwMTIzNDU2Nzg5MDE="; // 32 bytes, base64
const envWithRealKey = () => ({ ...env, CRED_ENCRYPTION_KEY: REAL_KEY }) as Env;

const baseReport = {
  id: "report-1",
  user_id: "user-1",
  name: "Fringe",
  shareable_link: "https://example.red61.co.uk/report",
  red61_username: "box-office",
  // Already v2, so the legacy upgrade doesn't run (see "stored password" tests).
  red61_password_encrypted: "v2:cipher",
  daily_update_timezone: "Europe/London",
  daily_update_mode: "every_day",
  last_sent_fingerprint: null as string | null,
  push_enabled: true,
  telegram_enabled: false,
  telegram_chat_id: null as number | null,
  telegram_linked_at: null as string | null,
  notify_show_sold: true,
  notify_show_gross: true,
  has_push_device: true,
};

const telegramOnly = {
  ...baseReport,
  push_enabled: false,
  has_push_device: false,
  telegram_enabled: true,
  telegram_chat_id: 42,
  telegram_linked_at: "2026-01-01T00:00:00Z",
};
const both = { ...telegramOnly, push_enabled: true, has_push_device: true };

const devices = [
  { id: "sub-1", endpoint: "https://fcm.googleapis.com/fcm/send/a", p256dh: "k", auth: "a", vapid_key_id: "x", failure_count: 0 },
  { id: "sub-2", endpoint: "https://web.push.apple.com/b", p256dh: "k", auth: "a", vapid_key_id: "x", failure_count: 4 },
];

const PARSED = {
  totalSoldCount: 1284,
  totalGrossProfit: 18420.5,
  eventCount: 3,
  venueCount: 2,
  performances: [{ eventTitle: "Show", soldCount: 1284, grossProfit: 18420.5 }],
};

function setup(report: Record<string, unknown> | null, overrides: Partial<Record<string, TableResult>> = {}) {
  return createSupabaseStub((call: RecordedCall) => {
    if (call.op === "rpc" && call.table === "claim_daily_check") return overrides.claim ?? { data: CLAIM, error: null };
    if (call.op === "rpc" && call.table === "prune_push_subscriptions") return { data: 0, error: null };
    if (call.op === "rpc" && call.table === "defer_daily_check") return overrides.defer ?? { data: "deferred", error: null };
    if (call.table === "reports_due_daily") return overrides.due ?? { data: report, error: null };
    if (call.table === "push_subscriptions" && call.op === "select") return overrides.devices ?? { data: devices, error: null };
    return undefined;
  });
}

const ok = (): PushResult => ({ status: "ok", httpStatus: 201 });
const pushAll = (result: () => PushResult) => vi.fn(async () => result());
const telegramOk = () => vi.fn(async () => ({ status: "ok" as const, messageId: 7 }));

function deferCalls(calls: RecordedCall[]) {
  return calls.filter((call) => call.op === "rpc" && call.table === "defer_daily_check");
}

function reportUpdates(calls: RecordedCall[]) {
  return calls.filter((call) => call.table === "reports" && call.op === "update");
}

/** Nothing written anywhere may hold the figures. */
function expectNoFigures(calls: RecordedCall[]) {
  for (const call of calls.filter((c) => c.op === "update" || c.op === "insert")) {
    const text = JSON.stringify(call.values);
    expect(text).not.toMatch(/1284|18420/);
    expect(text).not.toMatch(/last_snapshot|last_sold_count|performances/);
  }
}

beforeEach(() => {
  fetchRed61Report.mockReset();
  decryptSecret.mockReset();
  parseRed61Report.mockReset();
  decryptSecret.mockResolvedValue("plain-password");
  fetchRed61Report.mockResolvedValue("<html></html>");
  parseRed61Report.mockReturnValue(PARSED);
});

describe("loadCurrencyOverrides", () => {
  it("maps instance rows by hostname", async () => {
    const { client } = createSupabaseStub({
      instances: { data: [{ hostname: "tickets.example.com", currency_code: "EUR", currency_symbol: "€" }], error: null },
    });
    const overrides = await loadCurrencyOverrides(client);
    expect(overrides.get("tickets.example.com")).toEqual({ code: "EUR", symbol: "€" });
  });
});

describe("processReport: the day claim", () => {
  it("does nothing when another run already has the day", async () => {
    const { client, calls } = setup(baseReport, { claim: { data: null, error: null } });
    const sendPush = pushAll(ok);
    const outcome = await processReport(client, env, new Map(), "report-1", { sendPush });
    expect(outcome.kind).toBe("skipped");
    expect(fetchRed61Report).not.toHaveBeenCalled();
    expect(sendPush).not.toHaveBeenCalled();
    expect(calls.filter((call) => call.op !== "rpc")).toHaveLength(0);
  });

  it("retries without touching the report when the claim RPC fails", async () => {
    const { client } = setup(baseReport, { claim: { data: null, error: { message: "timeout", code: "57014" } } });
    const outcome = await processReport(client, env, new Map(), "report-1");
    expect(outcome.kind).toBe("retryable_error");
  });

  it("releases the claim when the report is no longer due", async () => {
    const { client, calls } = setup(null);
    const outcome = await processReport(client, env, new Map(), "report-1");
    expect(outcome.kind).toBe("skipped");
    const [release] = reportUpdates(calls);
    expect(release?.values).toEqual({ daily_claimed_at: null });
    expect(release?.filters).toEqual([
      ["id", "report-1"],
      ["daily_claimed_at", CLAIM],
    ]);
  });
});

describe("processReport: nothing deliverable", () => {
  it("doesn't fetch Red61 when push is on but there are no devices", async () => {
    const { client, calls } = setup({ ...baseReport, has_push_device: false });
    const outcome = await processReport(client, env, new Map(), "report-1");
    expect(outcome).toMatchObject({ kind: "skipped", reason: "Push enabled but no devices" });
    expect(fetchRed61Report).not.toHaveBeenCalled();
    const [done] = reportUpdates(calls);
    expect(done?.values).toMatchObject({ daily_completed_at: expect.any(String), last_daily_check_at: expect.any(String) });
  });

  it("doesn't fetch Red61 when Telegram is on but unlinked", async () => {
    const { client } = setup({ ...telegramOnly, telegram_chat_id: null });
    const outcome = await processReport(client, env, new Map(), "report-1");
    expect(outcome.kind).toBe("skipped");
    expect(fetchRed61Report).not.toHaveBeenCalled();
  });
});

describe("processReport: sending", () => {
  it("push only: sends to every device and completes the day", async () => {
    const { client, calls } = setup(baseReport);
    const sendPush = pushAll(ok);
    const sendTelegram = telegramOk();
    const outcome = await processReport(client, env, new Map(), "report-1", { sendPush, sendTelegram });

    expect(outcome.kind).toBe("sent");
    expect(sendPush).toHaveBeenCalledTimes(2);
    expect(sendTelegram).not.toHaveBeenCalled();
    const payload = JSON.parse((sendPush.mock.calls[0] as unknown as [unknown, string])[1]);
    expect(payload.notification).toMatchObject({ title: "Fringe", body: "1,284 sold · £18,420.50 gross" });
    expect(payload.app_data).toMatchObject({ userId: "user-1", reportId: "report-1", totalSoldCount: 1284 });
    // Session check before loading devices.
    expect(calls.find((call) => call.table === "prune_push_subscriptions")?.values).toEqual({ p_user_id: "user-1" });

    const completion = reportUpdates(calls).at(-1)!;
    expect(completion.values).toMatchObject({
      num_events: 3,
      num_venues: 2,
      last_check_error: null,
      daily_completed_at: expect.any(String),
    });
    expect(completion.values).not.toHaveProperty("last_sent_fingerprint");
    expect(completion.filters).toContainEqual(["daily_claimed_at", CLAIM]);

    const log = calls.find((call) => call.table === "message_log");
    expect(log?.values).toMatchObject({
      direction: "outbound",
      channel: "push",
      summary: "daily_update",
      metadata: { channels: { push: { sent: 2, failed: 0, gone: 0 } } },
    });
    const deviceUpdates = calls.filter((call) => call.table === "push_subscriptions" && call.op === "update");
    expect(deviceUpdates.map((call) => call.values)).toEqual([
      { last_success_at: expect.any(String), failure_count: 0 },
      { last_success_at: expect.any(String), failure_count: 0 },
    ]);
    expectNoFigures(calls);
  });

  it("Telegram only: respects notify_show_* in the message text", async () => {
    const { client, calls } = setup({ ...telegramOnly, notify_show_gross: false });
    const sendTelegram = telegramOk();
    const outcome = await processReport(client, env, new Map(), "report-1", { sendTelegram });
    expect(outcome.kind).toBe("sent");
    const [chatId, text] = sendTelegram.mock.calls[0] as unknown as [number, string];
    expect(chatId).toBe(42);
    expect(text).toContain("Total Sold: **1284**");
    expect(text).not.toContain("18420");
    expect(calls.find((call) => call.table === "message_log")?.values).toMatchObject({
      channel: "telegram",
      summary: "daily_update",
      metadata: { channels: { telegram: { ok: true, message_id: 7 } } },
    });
    expectNoFigures(calls);
  });

  it("both channels: sends to both", async () => {
    const { client, calls } = setup(both);
    const sendPush = pushAll(ok);
    const sendTelegram = telegramOk();
    const outcome = await processReport(client, env, new Map(), "report-1", { sendPush, sendTelegram });
    expect(outcome.kind).toBe("sent");
    expect(sendPush).toHaveBeenCalled();
    expect(sendTelegram).toHaveBeenCalled();
    expectNoFigures(calls);
  });

  it("one channel failing is partial: day stays done, no retry", async () => {
    const { client, calls } = setup(both);
    const sendPush = pushAll(() => ({ status: "retryable", httpStatus: 503, reason: "HTTP 503" }));
    const sendTelegram = telegramOk();
    const outcome = await processReport(client, env, new Map(), "report-1", { sendPush, sendTelegram });
    expect(outcome).toMatchObject({ kind: "partial", reason: "push retryable" });
    const completion = reportUpdates(calls).at(-1)!;
    expect(completion.values).toHaveProperty("daily_completed_at");
    expect(completion.values).not.toHaveProperty("daily_claimed_at");
  });

  it("every channel failing retryably backs off instead of retrying at once", async () => {
    const { client, calls } = setup(both);
    const sendPush = pushAll(() => ({ status: "retryable", httpStatus: 429, reason: "HTTP 429" }));
    const sendTelegram = vi.fn(async () => ({ status: "retryable" as const, error: "Too Many Requests" }));
    const outcome = await processReport(client, env, new Map(), "report-1", { sendPush, sendTelegram });
    expect(outcome.kind).toBe("deferred");
    // Counts from this fetch are kept, under the claim; the day isn't finished.
    const metadata = reportUpdates(calls).at(-1)!;
    expect(metadata.values).toMatchObject({ num_events: 3, last_check_error: null });
    expect(metadata.values).not.toHaveProperty("daily_completed_at");
    expect(metadata.values).not.toHaveProperty("daily_claimed_at");
    expect(metadata.filters).toContainEqual(["daily_claimed_at", CLAIM]);
    expect(deferCalls(calls)).toHaveLength(1);
    expect(deferCalls(calls)[0]!.values).toEqual({
      p_report_id: "report-1",
      p_claim: CLAIM,
      p_error: "Couldn't deliver the daily update; retrying.",
    });
    expectNoFigures(calls);
  });

  it("a permanent failure with no success keeps the day claimed", async () => {
    const { client, calls } = setup(telegramOnly);
    const sendTelegram = vi.fn(async () => ({ status: "failed" as const, error: "Forbidden: bot was blocked by the user" }));
    const outcome = await processReport(client, env, new Map(), "report-1", { sendTelegram });
    expect(outcome.kind).toBe("permanent_error");
    expect(reportUpdates(calls).at(-1)!.values).toHaveProperty("daily_completed_at");
  });

  it("removes gone subscriptions and drops a device after 5 failures", async () => {
    const { client, calls } = setup(baseReport);
    const sendPush = vi
      .fn()
      .mockResolvedValueOnce({ status: "gone", httpStatus: 410, reason: "HTTP 410" })
      .mockResolvedValueOnce({ status: "error", httpStatus: 400, reason: "HTTP 400" });
    const outcome = await processReport(client, env, new Map(), "report-1", { sendPush });
    // Both devices unusable now: nothing delivered, not retryable.
    expect(outcome.kind).toBe("permanent_error");
    const deletion = calls.find((call) => call.table === "push_subscriptions" && call.op === "delete");
    expect(deletion?.filters).toEqual([["id:in", ["sub-1", "sub-2"]]]);
  });

  it("counts a failure without deleting below the limit", async () => {
    const { client, calls } = setup(baseReport, {
      devices: { data: [{ ...devices[0], failure_count: 1 }], error: null },
    });
    const sendPush = pushAll(() => ({ status: "error", httpStatus: 400, reason: "HTTP 400" }));
    await processReport(client, env, new Map(), "report-1", { sendPush });
    const update = calls.find((call) => call.table === "push_subscriptions" && call.op === "update");
    expect(update?.values).toEqual({ failure_count: 2 });
    expect(calls.some((call) => call.table === "push_subscriptions" && call.op === "delete")).toBe(false);
  });

  it("doesn't log a push channel when no device took part", async () => {
    const { client, calls } = setup(both, { devices: { data: [], error: null } });
    const outcome = await processReport(client, env, new Map(), "report-1", {
      sendPush: pushAll(ok),
      sendTelegram: telegramOk(),
    });
    expect(outcome.kind).toBe("sent");
    const log = calls.find((call) => call.table === "message_log");
    expect(log?.values).toMatchObject({ channel: "telegram" });
    expect((log?.values as { metadata: { channels: Record<string, unknown> } }).metadata.channels).toEqual({
      telegram: { ok: true, message_id: 7 },
    });
  });

  it("skips when every device turned out to be signed out", async () => {
    const { client } = setup(baseReport, { devices: { data: [], error: null } });
    const sendPush = pushAll(ok);
    const outcome = await processReport(client, env, new Map(), "report-1", { sendPush });
    expect(outcome.kind).toBe("skipped");
    expect(sendPush).not.toHaveBeenCalled();
  });
});

describe("processReport: unexpected errors after the claim", () => {
  it("backs off when the fingerprint can't be computed", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { client, calls } = setup({ ...baseReport, daily_update_mode: "on_change" });
    const sendPush = pushAll(ok);
    const outcome = await processReport(client, { ...env, FINGERPRINT_KEY: "" } as Env, new Map(), "report-1", {
      sendPush,
    });
    expect(outcome.kind).toBe("deferred");
    expect(sendPush).not.toHaveBeenCalled();
    expect(deferCalls(calls)).toHaveLength(1);
    expect(deferCalls(calls)[0]!.values).toMatchObject({ p_claim: CLAIM });
    errorLog.mockRestore();
  });

  it("falls back to releasing the claim for a queue retry when defer_daily_check is unavailable", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    fetchRed61Report.mockRejectedValue(new Red61FetchError("Red61 returned 503", 503));
    const { client, calls } = setup(baseReport, {
      defer: { data: null, error: { message: "function not found", code: "PGRST202" } },
    });
    const outcome = await processReport(client, env, new Map(), "report-1");
    expect(outcome.kind).toBe("retryable_error");
    const release = reportUpdates(calls).at(-1)!;
    expect(release.values).toEqual({ last_check_error: "Red61 returned 503", daily_claimed_at: null });
    expect(release.filters).toContainEqual(["daily_claimed_at", CLAIM]);
    errorLog.mockRestore();
  });

  it("a push send that throws counts as retryable: backs off when it was the only channel", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { client, calls } = setup(baseReport);
    const sendPush = vi.fn(async (): Promise<PushResult> => {
      throw new Error("bad VAPID key");
    });
    const outcome = await processReport(client, env, new Map(), "report-1", { sendPush });
    expect(outcome.kind).toBe("deferred");
    expect(deferCalls(calls)).toHaveLength(1);
    errorLog.mockRestore();
  });

  it("a Telegram send that throws is partial when push got through (no resend)", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { client, calls } = setup(both);
    const sendTelegram = vi.fn(async () => {
      throw new Error("boom");
    });
    const outcome = await processReport(client, env, new Map(), "report-1", { sendPush: pushAll(ok), sendTelegram });
    expect(outcome).toMatchObject({ kind: "partial", reason: "telegram retryable" });
    expect(reportUpdates(calls).at(-1)!.values).toHaveProperty("daily_completed_at");
    errorLog.mockRestore();
  });

  it("a push send that throws is partial when Telegram got through", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { client, calls } = setup(both);
    const sendPush = vi.fn(async (): Promise<PushResult> => {
      throw new Error("bad VAPID key");
    });
    const outcome = await processReport(client, env, new Map(), "report-1", { sendPush, sendTelegram: telegramOk() });
    expect(outcome).toMatchObject({ kind: "partial", reason: "push retryable" });
    expect(reportUpdates(calls).at(-1)!.values).toHaveProperty("daily_completed_at");
    errorLog.mockRestore();
  });

  it("finishes the day (no resend) when something throws once sending has started", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { client, calls } = createSupabaseStub((call: RecordedCall) => {
      if (call.op === "rpc" && call.table === "claim_daily_check") return { data: CLAIM, error: null };
      if (call.table === "reports_due_daily") return { data: both, error: null };
      if (call.table === "push_subscriptions" && call.op === "select") return { data: devices, error: null };
      if (call.table === "message_log") throw new Error("boom");
      return undefined;
    });
    const sendPush = pushAll(ok);
    const sendTelegram = telegramOk();
    const outcome = await processReport(client, env, new Map(), "report-1", { sendPush, sendTelegram });
    expect(outcome.kind).toBe("permanent_error");
    const completion = reportUpdates(calls).at(-1)!;
    expect(completion.values).toMatchObject({ daily_completed_at: expect.any(String) });
    expect(completion.values).not.toHaveProperty("daily_claimed_at");
    errorLog.mockRestore();
  });
});

describe("processReport: Red61 errors", () => {
  it("a credential rejection is permanent: claim kept, fetching stopped", async () => {
    fetchRed61Report.mockRejectedValue(new Red61FetchError("Red61 returned 401", 401));
    const { client, calls } = setup(baseReport);
    const sendPush = pushAll(ok);
    const outcome = await processReport(client, env, new Map(), "report-1", { sendPush });
    expect(outcome.kind).toBe("permanent_error");
    expect(sendPush).not.toHaveBeenCalled();
    const update = reportUpdates(calls).at(-1)!;
    expect(update.values).toMatchObject({
      last_check_error: "Red61 returned 401",
      credentials_invalid_at: expect.any(String),
      daily_completed_at: expect.any(String),
    });
    expect(update.values).not.toHaveProperty("daily_claimed_at");
  });

  it("a refused link is permanent: day done, password left alone", async () => {
    fetchRed61Report.mockRejectedValue(new Red61FetchError("Destination hostname is not allowed.", undefined, true));
    const { client, calls } = setup(baseReport);
    const outcome = await processReport(client, env, new Map(), "report-1");
    expect(outcome.kind).toBe("permanent_error");
    const update = reportUpdates(calls).at(-1)!;
    expect(update.values).toMatchObject({
      last_check_error: "Destination hostname is not allowed.",
      daily_completed_at: expect.any(String),
    });
    expect(update.values).not.toHaveProperty("credentials_invalid_at");
    expect(update.values).not.toHaveProperty("daily_claimed_at");
  });

  it("a network error (no status) backs off for a later attempt", async () => {
    fetchRed61Report.mockRejectedValue(new Red61FetchError("Network error fetching Red61 report: reset"));
    const { client, calls } = setup(baseReport);
    const outcome = await processReport(client, env, new Map(), "report-1");
    expect(outcome.kind).toBe("deferred");
    expect(deferCalls(calls)[0]!.values).toEqual({
      p_report_id: "report-1",
      p_claim: CLAIM,
      p_error: "Network error fetching Red61 report: reset",
    });
    // defer_daily_check owns the claim and the error: no direct release.
    expect(reportUpdates(calls)).toHaveLength(0);
  });

  it("a transient failure backs off for a later attempt", async () => {
    fetchRed61Report.mockRejectedValue(new Red61FetchError("Red61 returned 503", 503));
    const { client, calls } = setup(baseReport);
    const outcome = await processReport(client, env, new Map(), "report-1");
    expect(outcome).toEqual({ kind: "deferred", reportId: "report-1", reason: "Red61 returned 503" });
    expect(deferCalls(calls)).toHaveLength(1);
  });

  it("a transient failure on the last attempt of the day is permanent", async () => {
    fetchRed61Report.mockRejectedValue(new Red61FetchError("Red61 returned 503", 503));
    const { client } = setup(baseReport, { defer: { data: "exhausted", error: null } });
    const outcome = await processReport(client, env, new Map(), "report-1");
    expect(outcome).toMatchObject({ kind: "permanent_error", reason: "Red61 returned 503 (gave up for today)" });
  });

  it("skips when the claim was lost before deferring", async () => {
    fetchRed61Report.mockRejectedValue(new Red61FetchError("Red61 returned 503", 503));
    const { client } = setup(baseReport, { defer: { data: null, error: null } });
    const outcome = await processReport(client, env, new Map(), "report-1");
    expect(outcome.kind).toBe("skipped");
  });

  it.each([404, 410])("a %i is final for the day: no retry, no backoff", async (status) => {
    fetchRed61Report.mockRejectedValue(new Red61FetchError(`Failed to fetch report: HTTP ${status}`, status));
    const { client, calls } = setup(baseReport);
    const outcome = await processReport(client, env, new Map(), "report-1");
    expect(outcome.kind).toBe("permanent_error");
    expect(deferCalls(calls)).toHaveLength(0);
    const update = reportUpdates(calls).at(-1)!;
    expect(update.values).toMatchObject({
      last_check_error: `Failed to fetch report: HTTP ${status}`,
      daily_completed_at: expect.any(String),
      last_daily_check_at: expect.any(String),
    });
    expect(update.values).not.toHaveProperty("credentials_invalid_at");
    expect(update.filters).toContainEqual(["daily_claimed_at", CLAIM]);
  });
});

describe("processReport: stored password", () => {
  it("decrypts with the report id as context", async () => {
    const { client } = setup(baseReport);
    await processReport(client, env, new Map(), "report-1", { sendPush: pushAll(ok) });
    expect(decryptSecret).toHaveBeenCalledWith("v2:cipher", "test-key", "report-1");
  });

  it("a password that can't be decrypted is final for the day, without calling Red61", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    decryptSecret.mockRejectedValue(new DOMException("bad tag", "OperationError"));
    const { client, calls } = setup(baseReport);
    const outcome = await processReport(client, env, new Map(), "report-1", { sendPush: pushAll(ok) });
    expect(outcome.kind).toBe("permanent_error");
    expect(fetchRed61Report).not.toHaveBeenCalled();
    expect(deferCalls(calls)).toHaveLength(0);
    expect(reportUpdates(calls).at(-1)!.values).toMatchObject({
      last_check_error: "Couldn't read the stored Red61 password.",
      daily_completed_at: expect.any(String),
    });
    errorLog.mockRestore();
  });

  it("re-encrypts a legacy ciphertext as v2, guarded by the old value", async () => {
    const { client, calls } = setup({ ...baseReport, red61_password_encrypted: "legacy-cipher" });
    const outcome = await processReport(client, envWithRealKey(), new Map(), "report-1", { sendPush: pushAll(ok) });
    expect(outcome.kind).toBe("sent");
    const upgrade = reportUpdates(calls).find((call) => "red61_password_encrypted" in (call.values as object))!;
    expect((upgrade.values as { red61_password_encrypted: string }).red61_password_encrypted).toMatch(/^v2:/);
    expect(upgrade.filters).toEqual([
      ["id", "report-1"],
      ["red61_password_encrypted", "legacy-cipher"],
      ["credentials_invalid_at:is", null],
    ]);
  });

  it("carries on when the legacy upgrade write fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { client } = createSupabaseStub((call: RecordedCall) => {
      if (call.op === "rpc" && call.table === "claim_daily_check") return { data: CLAIM, error: null };
      if (call.table === "reports_due_daily") return { data: { ...baseReport, red61_password_encrypted: "legacy" }, error: null };
      if (call.table === "push_subscriptions" && call.op === "select") return { data: devices, error: null };
      if (call.table === "reports" && call.op === "update" && "red61_password_encrypted" in (call.values as object)) {
        return { data: null, error: { message: "nope", code: "42501" } };
      }
      return undefined;
    });
    const outcome = await processReport(client, envWithRealKey(), new Map(), "report-1", { sendPush: pushAll(ok) });
    expect(outcome.kind).toBe("sent");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("couldn't upgrade"));
    warn.mockRestore();
  });

  it("doesn't rewrite a v2 ciphertext", async () => {
    const { client, calls } = setup(baseReport);
    await processReport(client, envWithRealKey(), new Map(), "report-1", { sendPush: pushAll(ok) });
    expect(reportUpdates(calls).some((call) => "red61_password_encrypted" in (call.values as object))).toBe(false);
  });
});

describe("processReport: Only when sales change", () => {
  it("skips the send when the fingerprint matches", async () => {
    const fingerprint = await dailyFingerprint(FINGERPRINT_KEY, "report-1", PARSED);
    const { client, calls } = setup({ ...baseReport, daily_update_mode: "on_change", last_sent_fingerprint: fingerprint });
    const sendPush = pushAll(ok);
    const outcome = await processReport(client, env, new Map(), "report-1", { sendPush });
    expect(outcome.kind).toBe("unchanged");
    expect(sendPush).not.toHaveBeenCalled();
    expect(reportUpdates(calls).at(-1)!.values).toHaveProperty("daily_completed_at");
  });

  it("sends and stores the new fingerprint (not the figures) when changed", async () => {
    const { client, calls } = setup({ ...baseReport, daily_update_mode: "on_change", last_sent_fingerprint: "v1:old" });
    const outcome = await processReport(client, env, new Map(), "report-1", { sendPush: pushAll(ok) });
    expect(outcome.kind).toBe("sent");
    const completion = reportUpdates(calls).at(-1)!;
    expect(completion.values).toMatchObject({ last_sent_fingerprint: expect.stringMatching(/^v1:[0-9a-f]{64}$/) });
    expectNoFigures(calls);
  });

  it("doesn't store a fingerprint when nothing was delivered", async () => {
    const { client, calls } = setup({ ...baseReport, daily_update_mode: "on_change" });
    await processReport(client, env, new Map(), "report-1", {
      sendPush: pushAll(() => ({ status: "retryable", httpStatus: 503, reason: "HTTP 503" })),
    });
    for (const update of reportUpdates(calls)) expect(update.values).not.toHaveProperty("last_sent_fingerprint");
  });
});

describe("processSharedReport: a recipient's daily update", () => {
  const recipientRow = { ...baseReport, user_id: "recipient-1", daily_update_mode: "on_change" };

  function setupShared(report: Record<string, unknown> | null, overrides: Partial<Record<string, TableResult>> = {}) {
    return createSupabaseStub((call: RecordedCall) => {
      if (call.op === "rpc" && call.table === "claim_share_daily_check") return overrides.claim ?? { data: CLAIM, error: null };
      if (call.op === "rpc" && call.table === "defer_share_daily_check") return overrides.defer ?? { data: "deferred", error: null };
      if (call.op === "rpc" && call.table === "prune_push_subscriptions") return { data: 0, error: null };
      if (call.table === "report_shares_due_daily") return overrides.due ?? { data: report, error: null };
      if (call.table === "push_subscriptions" && call.op === "select") return { data: devices, error: null };
      return undefined;
    });
  }

  const shareUpdates = (calls: RecordedCall[]) => calls.filter((call) => call.table === "report_shares" && call.op === "update");

  it("claims the recipient's day and loads their row, never the owner's", async () => {
    const { client, calls } = setupShared(recipientRow);
    await processSharedReport(client, env, new Map(), "report-1", "recipient-1", { sendPush: pushAll(ok) });
    expect(calls.find((call) => call.op === "rpc")).toMatchObject({
      table: "claim_share_daily_check",
      values: { p_report_id: "report-1", p_user_id: "recipient-1" },
    });
    expect(calls.some((call) => call.table === "claim_daily_check" || call.table === "reports_due_daily")).toBe(false);
    expect(calls.find((call) => call.table === "report_shares_due_daily")?.filters).toEqual([
      ["id", "report-1"],
      ["user_id", "recipient-1"],
    ]);
  });

  it("pushes to the recipient's devices and finishes their day, with counts on the report", async () => {
    const { client, calls } = setupShared(recipientRow);
    const sendPush = pushAll(ok);
    const outcome = await processSharedReport(client, env, new Map(), "report-1", "recipient-1", { sendPush });
    expect(outcome.kind).toBe("sent");
    expect(sendPush).toHaveBeenCalled();
    expect(calls.find((call) => call.table === "push_subscriptions")?.filters).toContainEqual(["user_id", "recipient-1"]);

    const [done] = shareUpdates(calls);
    expect(done.filters).toEqual([
      ["report_id", "report-1"],
      ["user_id", "recipient-1"],
      ["daily_claimed_at", CLAIM],
    ]);
    expect(done.values).toMatchObject({
      daily_completed_at: expect.any(String),
      last_sent_fingerprint: expect.stringMatching(/^v1:/),
      last_check_error: null,
    });
    expect(done.values).not.toHaveProperty("num_events");

    const reportWrites = reportUpdates(calls);
    expect(reportWrites).toHaveLength(1);
    expect(reportWrites[0].filters).toEqual([["id", "report-1"]]);
    expect(Object.keys(reportWrites[0].values as object).sort()).toEqual(
      ["currency_code", "currency_symbol", "last_checked_at", "num_events", "num_venues"].sort(),
    );
    expect(calls.find((call) => call.table === "message_log")?.values).toMatchObject({ user_id: "recipient-1" });
    expectNoFigures(calls);
  });

  it("skips the send when the figures haven't changed since the recipient's last one", async () => {
    const fingerprint = await dailyFingerprint(FINGERPRINT_KEY, "report-1", {
      totalSoldCount: PARSED.totalSoldCount,
      totalGrossProfit: PARSED.totalGrossProfit,
    });
    const { client } = setupShared({ ...recipientRow, last_sent_fingerprint: fingerprint });
    const sendPush = pushAll(ok);
    const outcome = await processSharedReport(client, env, new Map(), "report-1", "recipient-1", { sendPush });
    expect(outcome.kind).toBe("unchanged");
    expect(sendPush).not.toHaveBeenCalled();
  });

  it("stops every send for the report when Red61 rejects the password", async () => {
    fetchRed61Report.mockRejectedValue(new Red61FetchError("Red61 rejected the username or password.", 401));
    const { client, calls } = setupShared(recipientRow);
    const outcome = await processSharedReport(client, env, new Map(), "report-1", "recipient-1");
    expect(outcome.kind).toBe("permanent_error");
    expect(reportUpdates(calls)[0].values).toEqual({ credentials_invalid_at: expect.any(String) });
    expect(shareUpdates(calls)[0].values).toMatchObject({ last_check_error: expect.any(String), daily_completed_at: expect.any(String) });
  });

  it("backs off on the recipient's row when Red61 can't be reached", async () => {
    fetchRed61Report.mockRejectedValue(new Red61FetchError("Red61 returned 503", 503));
    const { client, calls } = setupShared(recipientRow);
    const outcome = await processSharedReport(client, env, new Map(), "report-1", "recipient-1");
    expect(outcome.kind).toBe("deferred");
    expect(calls.find((call) => call.table === "defer_share_daily_check")?.values).toMatchObject({
      p_report_id: "report-1",
      p_user_id: "recipient-1",
      p_claim: CLAIM,
    });
  });

  it("releases the recipient's claim when they're no longer due", async () => {
    const { client, calls } = setupShared(null);
    const outcome = await processSharedReport(client, env, new Map(), "report-1", "recipient-1");
    expect(outcome.kind).toBe("skipped");
    expect(shareUpdates(calls)[0].values).toEqual({ daily_claimed_at: null });
    expect(reportUpdates(calls)).toHaveLength(0);
  });
});

describe("dailyGroupFromMessage", () => {
  it("reads older single-target messages", () => {
    expect(dailyGroupFromMessage({ reportId: "r" })).toEqual({ reportId: "r", owner: true, recipientIds: [] });
    expect(dailyGroupFromMessage({ reportId: "r", recipientId: "u" })).toEqual({ reportId: "r", owner: false, recipientIds: ["u"] });
  });

  it("reads grouped messages", () => {
    expect(dailyGroupFromMessage({ reportId: "r", owner: true, recipientIds: ["a", "b", "a"] })).toEqual({
      reportId: "r",
      owner: true,
      recipientIds: ["a", "b"],
    });
    expect(dailyGroupFromMessage({ reportId: "r", owner: false, recipientIds: ["a"] }).owner).toBe(false);
  });
});

describe("processReportGroup: everyone due for one report", () => {
  const ownerRow = { ...baseReport, push_enabled: true, has_push_device: true };
  const recipientRow = (id: string) => ({ ...baseReport, user_id: id, push_enabled: true, has_push_device: true });

  function setupGroup() {
    return createSupabaseStub((call: RecordedCall) => {
      if (call.op === "rpc" && (call.table === "claim_daily_check" || call.table === "claim_share_daily_check")) {
        return { data: CLAIM, error: null };
      }
      if (call.op === "rpc" && (call.table === "defer_daily_check" || call.table === "defer_share_daily_check")) {
        return { data: "deferred", error: null };
      }
      if (call.op === "rpc" && call.table === "prune_push_subscriptions") return { data: 0, error: null };
      if (call.table === "reports_due_daily") return { data: ownerRow, error: null };
      if (call.table === "report_shares_due_daily") {
        const userId = call.filters.find(([column]) => column === "user_id")?.[1] as string;
        return { data: recipientRow(userId), error: null };
      }
      if (call.table === "push_subscriptions" && call.op === "select") return { data: devices, error: null };
      return undefined;
    });
  }

  it("fetches from Red61 once for the owner and two recipients", async () => {
    const { client } = setupGroup();
    const results = await processReportGroup(
      client,
      env,
      new Map(),
      { reportId: "report-1", owner: true, recipientIds: ["recipient-1", "recipient-2"] },
      { sendPush: pushAll(ok) },
    );
    expect(results.map((result) => [result.target.recipientId ?? "owner", result.outcome.kind])).toEqual([
      ["owner", "sent"],
      ["recipient-1", "sent"],
      ["recipient-2", "sent"],
    ]);
    expect(fetchRed61Report).toHaveBeenCalledTimes(1);
    expect(decryptSecret).toHaveBeenCalledTimes(1);
  });

  it("gives everyone the same Red61 error from one fetch", async () => {
    fetchRed61Report.mockRejectedValue(new Red61FetchError("Red61 returned 503", 503));
    const { client, calls } = setupGroup();
    const results = await processReportGroup(client, env, new Map(), {
      reportId: "report-1",
      owner: true,
      recipientIds: ["recipient-1"],
    });
    expect(results.map((result) => result.outcome.kind)).toEqual(["deferred", "deferred"]);
    expect(fetchRed61Report).toHaveBeenCalledTimes(1);
    expect(calls.filter((call) => call.table === "defer_daily_check")).toHaveLength(1);
    expect(calls.filter((call) => call.table === "defer_share_daily_check")).toHaveLength(1);
  });

  it("doesn't fetch for someone who isn't due after all", async () => {
    const { client } = createSupabaseStub((call: RecordedCall) => {
      if (call.op === "rpc" && call.table === "claim_share_daily_check") return { data: null, error: null };
      return undefined;
    });
    const results = await processReportGroup(client, env, new Map(), {
      reportId: "report-1",
      owner: false,
      recipientIds: ["recipient-1"],
    });
    expect(results[0].outcome.kind).toBe("skipped");
    expect(fetchRed61Report).not.toHaveBeenCalled();
  });
});
