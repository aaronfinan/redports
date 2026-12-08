import type { SupabaseClient } from "@supabase/supabase-js";
import {
  assertPushEndpoint,
  base64UrlDecode,
  base64UrlEncode,
  toArrayBuffer,
  vapidKeyId,
  type DeliveryChannelName,
  type PushSendMessage,
} from "@redports/core";
import { checkSameOriginJson, readJsonObject } from "$lib/server/api-guard";

/**
 * `/api/push/*`. Each route checks its own auth (hooks don't
 * guard /api), accepts same-origin JSON only, and writes through the
 * service-role client: browsers can't insert push subscriptions, so every
 * endpoint is validated here first. The web Worker never signs pushes; test
 * and report-added pushes go on the `redports-push-sends` queue.
 */

export const MAX_PUSH_DEVICES = 10;

export interface PushQueue {
  send(message: PushSendMessage): Promise<unknown>;
}

export interface PushRouteContext {
  request: Request;
  userId: string | null;
  /** The validated session's access token (for its session_id claim). */
  accessToken: string | null;
  /** Created only once the request has passed every check. */
  getAdmin: () => SupabaseClient;
}

const NO_STORE = { "Cache-Control": "no-store, private", "Content-Type": "application/json" };

function json(status: number, body: Record<string, unknown>, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...NO_STORE, ...headers } });
}

async function preflight(
  context: PushRouteContext,
): Promise<{ error: Response } | { body: Record<string, unknown>; userId: string }> {
  const guard = checkSameOriginJson(context.request);
  if (guard) return { error: json(guard.status, { error: guard.message }) };
  if (!context.userId) return { error: json(401, { error: "Sign in again to manage notifications." }) };
  const body = await readJsonObject(context.request);
  if (!body) return { error: json(400, { error: "Send a JSON object." }) };
  return { body, userId: context.userId };
}

/** The Supabase Auth session ID from an access token's claims, or null. */
export function sessionIdFromAccessToken(token: string | null): string | null {
  if (!token) return null;
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const claims = JSON.parse(new TextDecoder().decode(base64UrlDecode(part))) as { session_id?: unknown };
    const id = claims.session_id;
    return typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id) ? id : null;
  } catch {
    return null;
  }
}

/** "iPhone · Safari", "Android · Chrome", "Mac · Firefox"; never the raw user agent. */
export function deviceLabelFromUserAgent(ua: string | null): string {
  const agent = ua ?? "";
  const device = /iPhone/.test(agent)
    ? "iPhone"
    : /iPad/.test(agent)
      ? "iPad"
      : /Android/.test(agent)
        ? "Android"
        : /Windows/.test(agent)
          ? "Windows"
          : /Macintosh|Mac OS X/.test(agent)
            ? "Mac"
            : /CrOS/.test(agent)
              ? "Chromebook"
              : /Linux/.test(agent)
                ? "Linux"
                : "Browser";
  const browser = /Edg\//.test(agent)
    ? "Edge"
    : /OPR\/|Opera/.test(agent)
      ? "Opera"
      : /SamsungBrowser/.test(agent)
        ? "Samsung Internet"
        : /Firefox\/|FxiOS/.test(agent)
          ? "Firefox"
          : /Chrome\/|CriOS/.test(agent)
            ? "Chrome"
            : /Safari\//.test(agent)
              ? "Safari"
              : null;
  return browser ? `${device} · ${browser}` : device;
}

export type SubscriptionValidation =
  | { ok: true; endpoint: string; p256dh: string; auth: string }
  | { ok: false; error: string };

/**
 * Checks a PushSubscription's JSON: endpoint on the push-service allow-list
 * (https, no port or credentials), p256dh a real uncompressed P-256 point,
 * auth 16 bytes. Keys are returned in canonical unpadded base64url.
 */
export async function validateSubscription(body: Record<string, unknown>): Promise<SubscriptionValidation> {
  const endpoint = body.endpoint;
  const keys = body.keys as Record<string, unknown> | undefined;
  if (typeof endpoint !== "string" || !keys || typeof keys !== "object") {
    return { ok: false, error: "Missing subscription details." };
  }
  try {
    assertPushEndpoint(endpoint);
  } catch {
    return { ok: false, error: "This browser's push service isn't supported." };
  }
  if (typeof keys.p256dh !== "string" || typeof keys.auth !== "string" || keys.p256dh.length > 200 || keys.auth.length > 100) {
    return { ok: false, error: "Invalid subscription keys." };
  }
  let p256dh: Uint8Array;
  let auth: Uint8Array;
  try {
    p256dh = base64UrlDecode(keys.p256dh);
    auth = base64UrlDecode(keys.auth);
  } catch {
    return { ok: false, error: "Invalid subscription keys." };
  }
  if (p256dh.byteLength !== 65 || p256dh[0] !== 0x04 || auth.byteLength !== 16) {
    return { ok: false, error: "Invalid subscription keys." };
  }
  try {
    // Rejects points that aren't on the curve.
    await crypto.subtle.importKey("raw", toArrayBuffer(p256dh), { name: "ECDH", namedCurve: "P-256" }, false, []);
  } catch {
    return { ok: false, error: "Invalid subscription keys." };
  }
  return { ok: true, endpoint, p256dh: base64UrlEncode(p256dh), auth: base64UrlEncode(auth) };
}

/** `POST /api/push/subscribe` `{ endpoint, keys: { p256dh, auth } }` → `{ id }`. */
export async function handlePushSubscribe(context: PushRouteContext & { vapidPublicKey: string }): Promise<Response> {
  const pre = await preflight(context);
  if ("error" in pre) return pre.error;

  const sessionId = sessionIdFromAccessToken(context.accessToken);
  if (!sessionId) return json(401, { error: "Sign in again to turn on notifications." });

  const subscription = await validateSubscription(pre.body);
  if (!subscription.ok) return json(400, { error: subscription.error });

  let keyId: string;
  try {
    keyId = await vapidKeyId(context.vapidPublicKey);
  } catch {
    console.error("Push subscribe: PUBLIC_VAPID_PUBLIC_KEY is missing or invalid.");
    return json(503, { error: "Notifications aren't set up yet. Try again later." });
  }

  const { data, error } = await context.getAdmin().rpc("save_push_subscription", {
    p_user_id: pre.userId,
    p_endpoint: subscription.endpoint,
    p_p256dh: subscription.p256dh,
    p_auth: subscription.auth,
    p_session_id: sessionId,
    p_vapid_key_id: keyId,
    p_device_label: deviceLabelFromUserAgent(context.request.headers.get("user-agent")),
    p_max_devices: MAX_PUSH_DEVICES,
  });
  if (error || typeof data !== "string") {
    console.error(`Push subscribe failed (${error?.code ?? "no id"}).`);
    return json(502, { error: "Couldn't save this device. Try again." });
  }
  return json(200, { id: data });
}

/** `POST /api/push/unsubscribe` `{ endpoint }`: removes it only if it's this user's. */
export async function handlePushUnsubscribe(context: PushRouteContext): Promise<Response> {
  const pre = await preflight(context);
  if ("error" in pre) return pre.error;
  const endpoint = pre.body.endpoint;
  if (typeof endpoint !== "string" || endpoint.length === 0 || endpoint.length > 1024) {
    return json(400, { error: "Missing endpoint." });
  }
  const { error } = await context
    .getAdmin()
    .from("push_subscriptions")
    .delete()
    .eq("endpoint", endpoint)
    .eq("user_id", pre.userId);
  if (error) {
    console.error(`Push unsubscribe failed (${error.code ?? "unknown"}).`);
    return json(502, { error: "Couldn't remove this device. Try again." });
  }
  return json(200, { ok: true });
}

/**
 * `POST /api/push/test` `{ subscriptionId? }`: queues a test push, at most
 * one a minute per account (profiles.last_push_test_at, claimed atomically).
 */
export async function handlePushTest(context: PushRouteContext & { queue: PushQueue | undefined }): Promise<Response> {
  const pre = await preflight(context);
  if ("error" in pre) return pre.error;
  const requested = pre.body.subscriptionId;
  if (requested !== undefined && (typeof requested !== "string" || !/^[0-9a-f-]{36}$/i.test(requested))) {
    return json(400, { error: "Unknown device." });
  }
  if (!context.queue) {
    console.error("Push test: PUSH_QUEUE binding is missing.");
    return json(503, { error: "Notifications aren't set up yet. Try again later." });
  }

  const admin = context.getAdmin();
  let devices = admin.from("push_subscriptions").select("id").eq("user_id", pre.userId);
  if (requested) devices = devices.eq("id", requested);
  const { data: rows, error: devicesError } = await devices.limit(1);
  if (devicesError) return json(502, { error: "Couldn't check your devices. Try again." });
  if (!rows || rows.length === 0) {
    return json(409, { error: "Turn on notifications on this device first." });
  }

  const { data: wait, error: claimError } = await admin.rpc("claim_push_test", { p_user_id: pre.userId });
  if (claimError || typeof wait !== "number") return json(502, { error: "Couldn't send a test. Try again." });
  if (wait > 0) {
    return json(429, { error: `Test sent just now. Try again in ${wait} s.`, retryAfter: wait }, { "Retry-After": String(wait) });
  }

  await context.queue.send({ kind: "test", userId: pre.userId, ...(requested ? { subscriptionId: requested } : {}) });
  return json(202, { queued: true });
}

/**
 * For the Delivery card: call once when a channel is switched on
 * for a report. Ingest fetches the report and sends the "connected" message
 * to those channels (it also checks the channels are still on). Never throws.
 */
export async function enqueueReportAdded(
  queue: PushQueue | undefined,
  input: { userId: string; reportId: string; channels: DeliveryChannelName[] },
): Promise<boolean> {
  const channels = [...new Set(input.channels)];
  if (!queue || channels.length === 0) return false;
  try {
    await queue.send({ kind: "report_added", userId: input.userId, reportId: input.reportId, channels });
    return true;
  } catch (err) {
    console.error(`Report-added enqueue failed (${err instanceof Error ? err.name : "unknown"}).`);
    return false;
  }
}

/** Password changed or reset: no device keeps getting figures. */
export async function deleteUserPushSubscriptions(admin: SupabaseClient, userId: string): Promise<void> {
  const { error } = await admin.from("push_subscriptions").delete().eq("user_id", userId);
  if (error) console.error(`Push subscriptions delete failed (${error.code ?? "unknown"}).`);
}
