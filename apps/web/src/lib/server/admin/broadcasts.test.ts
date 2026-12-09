import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { createSupabaseStub } from "../testing/supabase-stub";
import { createAndQueueBroadcast } from "./broadcasts";

const profiles = [
  { id: "u1", email: "one@example.com", broadcast_emails: true, telegram_chat_id: null, telegram_linked_at: null },
  { id: "u2", email: "two@example.com", broadcast_emails: false, telegram_chat_id: null, telegram_linked_at: null },
];

function setup() {
  const stub = createSupabaseStub((call) => {
    if (call.table === "profiles" && call.op === "select") return { data: profiles, error: null };
    if (call.table === "push_subscriptions") return { data: [], error: null };
    if (call.table === "broadcasts" && call.op === "insert") return { data: { id: "b1" }, error: null };
    if (call.table === "broadcast_deliveries" && call.op === "insert") {
      const rows = call.values as Array<{ status: string }>;
      return { data: rows.map((row, index) => ({ id: `d${index}`, status: row.status })), error: null };
    }
    return undefined;
  });
  const sendBatch = vi.fn(async () => undefined);
  return { supabase: stub.client as unknown as SupabaseClient, calls: stub.calls, env: { BROADCAST_QUEUE: { sendBatch } } as never, sendBatch };
}

describe("createAndQueueBroadcast: email", () => {
  it("feature news: skips people who turned feature emails off", async () => {
    const { supabase, calls, env, sendBatch } = setup();
    const result = await createAndQueueBroadcast(supabase, env, {
      title: "Hello",
      message: "News",
      createdBy: "admin",
      audience: "email",
      emailKind: "feature",
    });

    expect(result).toEqual({ ok: true, broadcastId: "b1", queued: 1, skipped: 1 });
    expect(calls.find((call) => call.table === "broadcasts" && call.op === "insert")?.values).toMatchObject({
      channel: "email",
      email_kind: "feature",
    });
    expect(calls.find((call) => call.table === "broadcast_deliveries" && call.op === "insert")?.values).toEqual([
      { broadcast_id: "b1", user_id: "u1", channel: "email", status: "queued", error: null },
      { broadcast_id: "b1", user_id: "u2", channel: "email", status: "skipped", error: "Feature emails turned off" },
    ]);
    // Push devices don't matter for an email broadcast.
    expect(calls.some((call) => call.table === "push_subscriptions")).toBe(false);
    expect(sendBatch).toHaveBeenCalledWith([{ body: { deliveryId: "d0" } }]);
  });

  it("service notice: reaches everyone, opted out or not", async () => {
    const { supabase, calls, env } = setup();
    const result = await createAndQueueBroadcast(supabase, env, {
      title: "Outage",
      message: "Reports are paused.",
      createdBy: "admin",
      audience: "email",
      emailKind: "service",
    });

    expect(result).toEqual({ ok: true, broadcastId: "b1", queued: 2, skipped: 0 });
    expect(calls.find((call) => call.table === "broadcasts" && call.op === "insert")?.values).toMatchObject({
      channel: "email",
      email_kind: "service",
    });
  });

  it("app broadcasts have no email kind", async () => {
    const { supabase, calls, env } = setup();
    await createAndQueueBroadcast(supabase, env, { title: "Hi", message: "News", createdBy: "admin", emailKind: "service" });
    expect(calls.find((call) => call.table === "broadcasts" && call.op === "insert")?.values).toMatchObject({
      channel: "app",
      email_kind: null,
    });
  });
});
