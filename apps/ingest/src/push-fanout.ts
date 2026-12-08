import {
  sendPush,
  vapidKeyId,
  type PushPayload,
  type PushResult,
  type PushTarget,
  type SendPushOptions,
  type VapidKeys,
} from "@redports/core";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Env } from "./env";

/** Consecutive failures after which a device is dropped. */
export const MAX_PUSH_FAILURES = 5;
const CONCURRENCY = 4;

export type PushSender = (target: PushTarget, payload: string, options: SendPushOptions) => Promise<PushResult>;

export interface PushFanOutResult {
  /** ok: at least one device accepted. none: no usable device. */
  status: "ok" | "retryable" | "failed" | "none";
  sent: number;
  failed: number;
  gone: number;
}

interface SubscriptionRow {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  vapid_key_id: string;
  failure_count: number;
}

interface KeyringEntry {
  id: string;
  keys: VapidKeys;
}

const keyringCache = new Map<string, Promise<KeyringEntry[]>>();

/** The current VAPID pair, plus the previous one during a rotation. */
export function loadVapidKeyring(env: Env): Promise<KeyringEntry[]> {
  const cacheKey = `${env.VAPID_PUBLIC_KEY}|${env.VAPID_PREVIOUS_PUBLIC_KEY ?? ""}`;
  let pending = keyringCache.get(cacheKey);
  if (!pending) {
    pending = (async () => {
      const pairs: VapidKeys[] = [
        { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT },
      ];
      if (env.VAPID_PREVIOUS_PUBLIC_KEY && env.VAPID_PREVIOUS_PRIVATE_KEY) {
        pairs.push({
          publicKey: env.VAPID_PREVIOUS_PUBLIC_KEY,
          privateKey: env.VAPID_PREVIOUS_PRIVATE_KEY,
          subject: env.VAPID_SUBJECT,
        });
      }
      return Promise.all(pairs.map(async (keys) => ({ id: await vapidKeyId(keys.publicKey), keys })));
    })();
    pending.catch(() => keyringCache.delete(cacheKey));
    keyringCache.set(cacheKey, pending);
  }
  return pending;
}

async function runLimited<T, R>(items: T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]!);
    }
  });
  await Promise.all(workers);
  return results;
}

/**
 * Sends one payload to every current device of a user.
 * Devices whose sign-in session has ended are removed first, `gone` ones
 * are deleted, and a device is dropped after MAX_PUSH_FAILURES failures in
 * a row. Logs counts only: never endpoints or figures.
 */
export async function sendToUserDevices(
  supabase: SupabaseClient,
  env: Env,
  userId: string,
  payload: PushPayload,
  options: { topic?: string; subscriptionId?: string; send?: PushSender; label: string },
): Promise<PushFanOutResult> {
  const empty = { sent: 0, failed: 0, gone: 0 };

  // Subscriptions follow the session: drop ended sessions first.
  const { error: pruneError } = await supabase.rpc("prune_push_subscriptions", { p_user_id: userId });
  if (pruneError) {
    console.error(`${options.label}: push session check failed (${pruneError.code ?? "unknown"})`);
    return { status: "retryable", ...empty };
  }

  let query = supabase
    .from("push_subscriptions")
    .select("id, endpoint, p256dh, auth, vapid_key_id, failure_count")
    .eq("user_id", userId);
  if (options.subscriptionId) query = query.eq("id", options.subscriptionId);
  const { data, error } = await query;
  if (error) {
    console.error(`${options.label}: push device load failed (${error.code ?? "unknown"})`);
    return { status: "retryable", ...empty };
  }
  const rows = (data ?? []) as SubscriptionRow[];
  if (rows.length === 0) return { status: "none", ...empty };

  const keyring = await loadVapidKeyring(env);
  const current = keyring[0]!;
  const body = JSON.stringify(payload);
  const send = options.send ?? sendPush;

  const results = await runLimited(rows, CONCURRENCY, async (row) => {
    const keys = keyring.find((entry) => entry.id === row.vapid_key_id) ?? current;
    const result = await send(
      { endpoint: row.endpoint, p256dh: row.p256dh, auth: row.auth },
      body,
      { vapid: keys.keys, ...(options.topic ? { topic: options.topic } : {}) },
    );
    return { row, result };
  });

  let sent = 0;
  let failed = 0;
  let gone = 0;
  let retryable = 0;
  const now = new Date().toISOString();
  const deletions: string[] = [];

  for (const { row, result } of results) {
    if (result.status === "ok") {
      sent += 1;
      await supabase.from("push_subscriptions").update({ last_success_at: now, failure_count: 0 }).eq("id", row.id);
      continue;
    }
    if (result.status === "gone") {
      gone += 1;
      deletions.push(row.id);
      if (result.httpStatus === null) {
        // Rejected before sending (endpoint off the allow-list, bad keys).
        console.error(JSON.stringify({ alert: "push_endpoint_rejected", label: options.label, reason: result.reason }));
      }
      continue;
    }
    failed += 1;
    if (result.status === "retryable") retryable += 1;
    const failures = row.failure_count + 1;
    if (failures >= MAX_PUSH_FAILURES) deletions.push(row.id);
    else await supabase.from("push_subscriptions").update({ failure_count: failures }).eq("id", row.id);
  }

  if (deletions.length > 0) {
    await supabase.from("push_subscriptions").delete().in("id", deletions);
  }

  if (failed > 0 || gone > 0) {
    console.log(JSON.stringify({ event: "push_fanout", label: options.label, sent, failed, gone }));
  }

  const status: PushFanOutResult["status"] =
    sent > 0 ? "ok" : retryable > 0 && retryable === failed ? "retryable" : failed > 0 ? "failed" : "none";
  return { status, sent, failed, gone };
}
