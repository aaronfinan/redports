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
