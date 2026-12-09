import { describe, expect, it, vi } from "vitest";
import type { PushResult } from "@redports/core";
import type { Env } from "../src/env";
import { processBroadcastDelivery } from "../src/process-broadcast";
import { createSupabaseStub, type RecordedCall } from "./supabase-stub";

const env = {
  SITE_URL: "https://redports.app",
  // Not a usable VAPID key: only reached if a send actually happens.
  VAPID_PUBLIC_KEY: "x",
  VAPID_PRIVATE_KEY: "y",
  VAPID_SUBJECT: "mailto:support@redports.app",
} as unknown as Env;

const delivery = {
  id: "delivery-1",
  broadcast_id: "broadcast-1",
  user_id: "user-1",
  channel: "push",
  status: "queued",
  attempts: 0,
  broadcasts: { title: "Hello", message: "News" },
  profiles: { telegram_chat_id: null },
};
const device = { id: "sub-1", endpoint: "https://fcm.googleapis.com/x", p256dh: "k", auth: "a", vapid_key_id: "v", failure_count: 0 };

function stub(attempts = 0) {
  return createSupabaseStub((call: RecordedCall) => {
    if (call.table === "broadcast_deliveries" && call.op === "select" && call.filters.some(([c]) => c === "id")) {
      return { data: { ...delivery, attempts }, error: null };
    }
    if (call.table === "broadcast_deliveries" && call.op === "select") return { data: [{ status: "queued" }], error: null };
    if (call.table === "push_subscriptions" && call.op === "select") return { data: [device], error: null };
    if (call.table === "prune_push_subscriptions") return { data: 0, error: null };
    return undefined;
  });
}

describe("processBroadcastDelivery: push that throws", () => {
  const throwing = vi.fn(async (): Promise<PushResult> => {
    throw new Error("bad VAPID key");
  });

  it("records the attempt and retries instead of throwing", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { client, calls } = stub(0);
    const outcome = await processBroadcastDelivery(client, env, "delivery-1", { sendPush: throwing });
    expect(outcome).toBe("retry");
    const mark = calls.find((call) => call.table === "broadcast_deliveries" && call.op === "update");
    expect(mark?.values).toMatchObject({ status: "queued", attempts: 1, error: "Push services unavailable" });
    errorLog.mockRestore();
  });

  it("gives up after the last attempt", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { client, calls } = stub(2);
    const outcome = await processBroadcastDelivery(client, env, "delivery-1", { sendPush: throwing });
    expect(outcome).toBe("ack");
    const mark = calls.find((call) => call.table === "broadcast_deliveries" && call.op === "update");
    expect(mark?.values).toMatchObject({ status: "failed", attempts: 3 });
    errorLog.mockRestore();
  });
});

describe("processBroadcastDelivery: email", () => {
  const profile = {
    telegram_chat_id: null,
    email: "fan@example.com",
    broadcast_emails: true,
    email_unsubscribe_token: "3f1c1d4e-1111-4a2b-9c3d-123456789abc",
  };

  function emailStub(profileOverrides: Partial<typeof profile> = {}, attempts = 0, emailKind: string | null = "feature") {
    return createSupabaseStub((call: RecordedCall) => {
      if (call.table === "broadcast_deliveries" && call.op === "select" && call.filters.some(([c]) => c === "id")) {
        return {
          data: {
            ...delivery,
            channel: "email",
            attempts,
            broadcasts: { ...delivery.broadcasts, email_kind: emailKind },
            profiles: { ...profile, ...profileOverrides },
          },
          error: null,
        };
      }
      if (call.table === "broadcast_deliveries" && call.op === "select") return { data: [{ status: "sent" }], error: null };
      return undefined;
    });
  }

  function markOf(calls: RecordedCall[]) {
    return calls.find((call) => call.table === "broadcast_deliveries" && call.op === "update")?.values;
  }

  it("sends to the sign-in address with an opt-out link", async () => {
    const send = vi.fn(async () => ({ messageId: "msg-1" }));
    const { client, calls } = emailStub();
    const outcome = await processBroadcastDelivery(client, { ...env, EMAIL: { send } } as Env, "delivery-1");
    expect(outcome).toBe("ack");
    expect(send).toHaveBeenCalledTimes(1);
    const message = (send.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(message).toMatchObject({
      from: { email: "no-reply@redports.app", name: "Redports" },
      to: "fan@example.com",
      subject: "Hello",
      headers: { "List-Unsubscribe": `<https://redports.app/email/unsubscribe?token=${profile.email_unsubscribe_token}>` },
    });
    expect(markOf(calls)).toMatchObject({ status: "sent", provider_message_id: "msg-1", attempts: 1 });
    const log = calls.find((call) => call.table === "message_log" && call.op === "insert");
    expect(log?.values).toMatchObject({ channel: "email" });
  });

  it("skips someone who turned feature emails off after it was queued", async () => {
    const send = vi.fn(async () => ({ messageId: "msg-1" }));
    const { client, calls } = emailStub({ broadcast_emails: false });
    expect(await processBroadcastDelivery(client, { ...env, EMAIL: { send } } as Env, "delivery-1")).toBe("ack");
    expect(send).not.toHaveBeenCalled();
    expect(markOf(calls)).toMatchObject({ status: "skipped", error: "Feature emails turned off" });
  });

  it("sends a service notice to someone who turned feature emails off, with no unsubscribe header", async () => {
    const send = vi.fn(async () => ({ messageId: "msg-2" }));
    const { client, calls } = emailStub({ broadcast_emails: false }, 0, "service");
    expect(await processBroadcastDelivery(client, { ...env, EMAIL: { send } } as Env, "delivery-1")).toBe("ack");
    const message = (send.mock.calls[0] as unknown as [{ headers: Record<string, string>; text: string }])[0];
    expect(message.headers).toEqual({});
    expect(message.text).not.toContain("unsubscribe");
    expect(markOf(calls)).toMatchObject({ status: "sent" });
  });

  it("fails clearly without the binding", async () => {
    const { client, calls } = emailStub();
    expect(await processBroadcastDelivery(client, env, "delivery-1")).toBe("ack");
    expect(markOf(calls)).toMatchObject({ status: "failed", error: "Email sending not set up" });
  });

  it("retries a rate limit, and logs only the code", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const send = vi.fn(async () => {
      throw Object.assign(new Error("fan@example.com: slow down"), { code: "E_RATE_LIMIT_EXCEEDED" });
    });
    const { client, calls } = emailStub();
    expect(await processBroadcastDelivery(client, { ...env, EMAIL: { send } } as Env, "delivery-1")).toBe("retry");
    expect(markOf(calls)).toMatchObject({ status: "queued", error: "Email not sent (E_RATE_LIMIT_EXCEEDED)", attempts: 1 });
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain("fan@example.com");
    errorLog.mockRestore();
  });

  it("doesn't retry a suppressed address", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const send = vi.fn(async () => {
      throw Object.assign(new Error("suppressed"), { code: "E_RECIPIENT_SUPPRESSED" });
    });
    const { client, calls } = emailStub();
    expect(await processBroadcastDelivery(client, { ...env, EMAIL: { send } } as Env, "delivery-1")).toBe("ack");
    expect(markOf(calls)).toMatchObject({ status: "failed" });
    errorLog.mockRestore();
  });
});
