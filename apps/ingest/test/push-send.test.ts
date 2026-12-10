import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { base64UrlEncode, Red61FetchError, type PushResult } from "@redports/core";
import type { Env } from "../src/env";
import { findMissedDailySends, handleDeadLetterBatch } from "../src/monitoring";
import { processPushSend } from "../src/process-push-send";
import { createSupabaseStub, type RecordedCall, type TableResult } from "./supabase-stub";

const fetchRed61Report = vi.fn();
const parseRed61Report = vi.fn();
const decryptSecret = vi.fn();

vi.mock("@redports/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@redports/core")>();
  return {
    ...actual,
    fetchRed61Report: (...args: unknown[]) => fetchRed61Report(...args),
    decryptSecret: (...args: unknown[]) => decryptSecret(...args),
    parseRed61Report: (...args: unknown[]) => parseRed61Report(...args),
  };
});

let env: Env;
beforeAll(async () => {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"])) as CryptoKeyPair;
  env = {
    CRED_ENCRYPTION_KEY: "k",
    TELEGRAM_BOT_TOKEN: "bot",
    SITE_URL: "https://redports.app",
    VAPID_PUBLIC_KEY: base64UrlEncode(new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer)),
    VAPID_PRIVATE_KEY: (await crypto.subtle.exportKey("jwk", pair.privateKey)).d!,
    VAPID_SUBJECT: "mailto:support@redports.app",
    FINGERPRINT_KEY: "x".repeat(32),
  } as unknown as Env;
});

beforeEach(() => {
  fetchRed61Report.mockReset();
  parseRed61Report.mockReset();
  decryptSecret.mockReset();
  decryptSecret.mockResolvedValue("plain");
  fetchRed61Report.mockResolvedValue("<html>");
  parseRed61Report.mockReturnValue({ totalSoldCount: 12, totalGrossProfit: 340, eventCount: 1, venueCount: 1, performances: [] });
});

const device = { id: "sub-1", endpoint: "https://fcm.googleapis.com/x", p256dh: "k", auth: "a", vapid_key_id: "v", failure_count: 0 };
const report = {
  id: "report-1",
  user_id: "user-1",
  name: "Fringe",
  shareable_link: "https://x.red61.co.uk/r",
  red61_username: "u",
  red61_password_encrypted: "v2:c",
  is_active: true,
  credentials_invalid_at: null,
  push_enabled: true,
  telegram_enabled: true,
  daily_update_timezone: "Europe/London",
};
const profile = { telegram_chat_id: 9, telegram_linked_at: "2026-01-01T00:00:00Z", notify_show_sold: false, notify_show_gross: false };

function stub(overrides: Partial<Record<string, TableResult>> = {}) {
  return createSupabaseStub((call: RecordedCall) => {
    if (call.table === "prune_push_subscriptions") return { data: 0, error: null };
    if (call.table === "push_subscriptions" && call.op === "select") return overrides.devices ?? { data: [device], error: null };
    if (call.table === "reports" && call.op === "select") return overrides.report ?? { data: report, error: null };
    if (call.table === "profiles") return { data: profile, error: null };
    if (call.table === "report_shares") return overrides.report_shares ?? { data: null, error: null };
    return undefined;
  });
}

const ok = vi.fn(async (): Promise<PushResult> => ({ status: "ok", httpStatus: 201 }));

describe("processPushSend: test push", () => {
  it("sends the test payload to the chosen device only", async () => {
    const { client, calls } = stub();
    const sendPush = vi.fn(async (): Promise<PushResult> => ({ status: "ok", httpStatus: 201 }));
    const outcome = await processPushSend(client, env, new Map(), { kind: "test", userId: "user-1", subscriptionId: "sub-1" }, { sendPush });
    expect(outcome).toBe("ack");
    expect(sendPush).toHaveBeenCalledTimes(1);
    const payload = JSON.parse((sendPush.mock.calls[0] as unknown as [unknown, string])[1]);
    expect(payload.app_data).toEqual({ v: 1, kind: "test", userId: "user-1" });
    const select = calls.find((call) => call.table === "push_subscriptions" && call.op === "select");
    expect(select?.filters).toEqual([
      ["user_id", "user-1"],
      ["id", "sub-1"],
    ]);
    expect(fetchRed61Report).not.toHaveBeenCalled();
  });

  it("drops malformed messages", async () => {
    const { client } = stub();
    expect(await processPushSend(client, env, new Map(), { kind: "nope" })).toBe("ack");
  });
});

describe("processPushSend: report added", () => {
  it("fetches once and sends to push and Telegram, hiding figures as set", async () => {
    const { client, calls } = stub();
    const sendTelegram = vi.fn(async () => ({ status: "ok" as const, messageId: 1 }));
    const outcome = await processPushSend(
      client,
      env,
      new Map(),
      { kind: "report_added", userId: "user-1", reportId: "report-1", channels: ["push", "telegram"] },
      { sendPush: ok, sendTelegram },
    );
    expect(outcome).toBe("ack");
    expect(fetchRed61Report).toHaveBeenCalledTimes(1);
    const payload = JSON.parse((ok.mock.calls.at(-1) as unknown as [unknown, string])[1]);
    expect(payload.notification.body).toBe("Fringe is connected to Redports");
    expect(payload.app_data.totalSoldCount).toBe(12);
    const text = (sendTelegram.mock.calls[0] as unknown as [number, string])[1];
    expect(text).not.toMatch(/12|340/);
    const log = calls.find((call) => call.table === "message_log");
    expect(log?.values).toMatchObject({ summary: "report_added", direction: "outbound" });
    expect(JSON.stringify(log?.values)).not.toMatch(/340/);
  });

  it("sends nothing to someone the report isn't shared with", async () => {
    const { client, calls } = stub({ report_shares: { data: null, error: null } });
    const sendPush = vi.fn(ok);
    const outcome = await processPushSend(
      client,
      env,
      new Map(),
      { kind: "report_added", userId: "someone-else", reportId: "report-1", channels: ["push"] },
      { sendPush },
    );
    expect(outcome).toBe("ack");
    expect(calls.find((call) => call.table === "report_shares")?.filters).toEqual([
      ["report_id", "report-1"],
      ["user_id", "someone-else"],
    ]);
    expect(fetchRed61Report).not.toHaveBeenCalled();
    expect(sendPush).not.toHaveBeenCalled();
  });

  it("sends a recipient's message to them, with their own channels", async () => {
    const { client, calls } = stub({
      report_shares: { data: { push_enabled: true, telegram_enabled: false, daily_update_timezone: "UTC" }, error: null },
    });
    const sendPush = vi.fn(ok);
    const outcome = await processPushSend(
      client,
      env,
      new Map(),
      { kind: "report_added", userId: "recipient-1", reportId: "report-1", channels: ["push"] },
      { sendPush },
    );
    expect(outcome).toBe("ack");
    expect(sendPush).toHaveBeenCalled();
    expect(calls.find((call) => call.table === "profiles")?.filters).toEqual([["id", "recipient-1"]]);
    expect(calls.find((call) => call.table === "push_subscriptions")?.filters).toContainEqual(["user_id", "recipient-1"]);
    expect(calls.find((call) => call.table === "message_log")?.values).toMatchObject({
      user_id: "recipient-1",
      report_id: "report-1",
      summary: "report_added",
    });
  });

  it("retries a transient Red61 failure and stops on a rejected password", async () => {
    fetchRed61Report.mockRejectedValueOnce(new Red61FetchError("503", 503));
    const first = stub();
    expect(
      await processPushSend(first.client, env, new Map(), { kind: "report_added", userId: "user-1", reportId: "report-1", channels: ["push"] }, { sendPush: ok }),
    ).toBe("retry");

    fetchRed61Report.mockRejectedValueOnce(new Red61FetchError("401", 401));
    const second = stub();
    expect(
      await processPushSend(second.client, env, new Map(), { kind: "report_added", userId: "user-1", reportId: "report-1", channels: ["push"] }, { sendPush: ok }),
    ).toBe("ack");
    expect(second.calls.find((call) => call.table === "reports" && call.op === "update")?.values).toMatchObject({
      credentials_invalid_at: expect.any(String),
    });
  });

  it("acks a refused Red61 link instead of retrying it", async () => {
    fetchRed61Report.mockRejectedValueOnce(new Red61FetchError("Destination hostname is not allowed.", undefined, true));
    const { client } = stub();
    expect(
      await processPushSend(client, env, new Map(), { kind: "report_added", userId: "user-1", reportId: "report-1", channels: ["push"] }, { sendPush: ok }),
    ).toBe("ack");

    // A network error has no status either, but can recover.
    fetchRed61Report.mockRejectedValueOnce(new Red61FetchError("Network error fetching Red61 report: reset"));
    const second = stub();
    expect(
      await processPushSend(second.client, env, new Map(), { kind: "report_added", userId: "user-1", reportId: "report-1", channels: ["push"] }, { sendPush: ok }),
    ).toBe("retry");
  });

  it.each([404, 410])("acks a Red61 %i instead of retrying it", async (status) => {
    fetchRed61Report.mockRejectedValueOnce(new Red61FetchError(`HTTP ${status}`, status));
    const { client } = stub();
    expect(
      await processPushSend(client, env, new Map(), { kind: "report_added", userId: "user-1", reportId: "report-1", channels: ["push"] }, { sendPush: ok }),
    ).toBe("ack");
  });

  it("decrypts with the report id as context, and acks when it can't", async () => {
    const { client } = stub();
    await processPushSend(client, env, new Map(), { kind: "report_added", userId: "user-1", reportId: "report-1", channels: ["push"] }, { sendPush: ok });
    expect(decryptSecret).toHaveBeenCalledWith("v2:c", "k", "report-1");

    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    decryptSecret.mockRejectedValueOnce(new Error("bad tag"));
    fetchRed61Report.mockClear();
    const second = stub();
    expect(
      await processPushSend(second.client, env, new Map(), { kind: "report_added", userId: "user-1", reportId: "report-1", channels: ["push"] }, { sendPush: ok }),
    ).toBe("ack");
    expect(fetchRed61Report).not.toHaveBeenCalled();
    errorLog.mockRestore();
  });

  it("a push send that throws doesn't resend Telegram: acked when Telegram got through", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { client, calls } = stub();
    const sendTelegram = vi.fn(async () => ({ status: "ok" as const, messageId: 1 }));
    const outcome = await processPushSend(
      client,
      env,
      new Map(),
      { kind: "report_added", userId: "user-1", reportId: "report-1", channels: ["push", "telegram"] },
      {
        sendPush: vi.fn(async (): Promise<PushResult> => {
          throw new Error("bad VAPID key");
        }),
        sendTelegram,
      },
    );
    expect(outcome).toBe("ack");
    expect(sendTelegram).toHaveBeenCalledTimes(1);
    expect(calls.find((call) => call.table === "message_log")).toBeDefined();
    errorLog.mockRestore();
  });

  it("a push send that throws is retried when push was the only channel", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { client } = stub();
    const outcome = await processPushSend(
      client,
      env,
      new Map(),
      { kind: "report_added", userId: "user-1", reportId: "report-1", channels: ["push"] },
      {
        sendPush: vi.fn(async (): Promise<PushResult> => {
          throw new Error("bad VAPID key");
        }),
      },
    );
    expect(outcome).toBe("retry");
    errorLog.mockRestore();
  });

  it("a Telegram send that throws doesn't fail the message once push got through", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { client } = stub();
    const outcome = await processPushSend(
      client,
      env,
      new Map(),
      { kind: "report_added", userId: "user-1", reportId: "report-1", channels: ["push", "telegram"] },
      {
        sendPush: ok,
        sendTelegram: vi.fn(async () => {
          throw new Error("boom");
        }),
      },
    );
    expect(outcome).toBe("ack");
    errorLog.mockRestore();
  });

  it("doesn't log a push channel when no device took part", async () => {
    const { client, calls } = stub({ devices: { data: [], error: null } });
    const sendTelegram = vi.fn(async () => ({ status: "ok" as const, messageId: 1 }));
    const outcome = await processPushSend(
      client,
      env,
      new Map(),
      { kind: "report_added", userId: "user-1", reportId: "report-1", channels: ["push", "telegram"] },
      { sendPush: ok, sendTelegram },
    );
    expect(outcome).toBe("ack");
    const log = calls.find((call) => call.table === "message_log");
    expect(log?.values).toMatchObject({ channel: "telegram" });
    expect((log?.values as { metadata: { channels: Record<string, unknown> } }).metadata.channels).toEqual({
      telegram: { ok: true, message_id: 1 },
    });
  });

  it("retries only when every channel failed transiently", async () => {
    const { client } = stub();
    const outcome = await processPushSend(
      client,
      env,
      new Map(),
      { kind: "report_added", userId: "user-1", reportId: "report-1", channels: ["push", "telegram"] },
      {
        sendPush: vi.fn(async (): Promise<PushResult> => ({ status: "retryable", httpStatus: 503, reason: "x" })),
        sendTelegram: vi.fn(async () => ({ status: "ok" as const, messageId: 1 })),
      },
    );
    expect(outcome).toBe("ack");
  });
});

describe("monitoring", () => {
  const now = new Date("2026-12-08T12:00:00Z");

  it("flags due reports whose last settled send time has no completed send", () => {
    const old = "2026-01-01T00:00:00Z";
    const at = (time: string, daily_completed_at: string | null, daily_update_timezone = "UTC") => ({
      daily_update_time: time,
      daily_update_timezone,
      daily_completed_at,
    });
    expect(
      findMissedDailySends(
        [
          { id: "fine", created_at: old, ...at("06:00:00", "2026-12-08T06:02:00Z") },
          { id: "missed", created_at: old, ...at("06:00:00", "2026-12-06T06:02:00Z") },
          // Yesterday's 23:45 send finished after midnight: still yesterday's.
          { id: "late-finish", created_at: old, ...at("23:45:00", "2026-12-08T00:05:00Z") },
          // Today's 10:00 send hasn't come round yet; yesterday's was sent.
          { id: "not-yet", created_at: old, ...at("10:00:00", "2026-12-07T10:01:00Z") },
          // Today's 09:30 send is still inside its retry grace (12:00 now, 3 h).
          { id: "retrying", created_at: old, ...at("09:30:00", "2026-12-07T09:31:00Z") },
          { id: "late-missed", created_at: old, ...at("23:45:00", "2026-12-07T00:05:00Z") },
          { id: "local-zone", created_at: old, ...at("06:00:00", "2026-12-07T17:01:00Z", "Pacific/Auckland") },
          { id: "never", created_at: "2026-11-01T00:00:00Z", ...at("06:00:00", null) },
          { id: "new", created_at: "2026-12-08T01:00:00Z", ...at("06:00:00", null) },
        ],
        now,
      ),
    ).toEqual(["missed", "late-missed", "never"]);
  });

  it("acks and logs dead-lettered messages", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const ack = vi.fn();
    handleDeadLetterBatch({
      queue: "redports-report-checks-dlq",
      messages: [{ body: { reportId: "r1" }, ack }, { body: { deliveryId: "d1" }, ack }],
    } as unknown as MessageBatch<unknown>);
    expect(ack).toHaveBeenCalledTimes(2);
    const line = JSON.parse(error.mock.calls[0]![0] as string);
    expect(line).toEqual({ alert: "dlq_messages", queue: "redports-report-checks-dlq", count: 2, ids: ["r1", "d1"] });
    error.mockRestore();
  });
});
