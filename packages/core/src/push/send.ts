/**
 * Sends one Web Push message: endpoint checks, encryption, VAPID, and a
 * plain mapping of the push service's answer.
 */

import { assertSafeHttpsUrl, UnsafeUrlError } from "../safe-fetch.js";
import { base64UrlEncode, sha256, toArrayBuffer, utf8 } from "./bytes.js";
import { encryptPushPayload, type EncryptPushOptions, type PushSubscriptionKeys } from "./encrypt.js";
import { vapidAuthorizationHeader, type VapidKeys } from "./vapid.js";

/**
 * Push services Redports will send to. Matched as the host itself
 * or any subdomain of it, so `web.push.apple.com` and
 * `wns2-par02p.notify.windows.com` pass and `evilpush.apple.com.example`
 * doesn't.
 */
export const PUSH_SERVICE_HOSTS = [
  "push.apple.com",
  "fcm.googleapis.com",
  "notify.windows.com",
  "updates.push.services.mozilla.com",
] as const;

export const MAX_PUSH_ENDPOINT_LENGTH = 1024;

export function isAllowedPushHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return PUSH_SERVICE_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
}

/**
 * Throws UnsafeUrlError unless the endpoint is https, on an allowed push
 * service, with no port or credentials. Run when a subscription is saved and
 * again before every send.
 */
export function assertPushEndpoint(endpoint: string): URL {
  if (typeof endpoint !== "string" || endpoint.length === 0 || endpoint.length > MAX_PUSH_ENDPOINT_LENGTH) {
    throw new UnsafeUrlError("Push endpoint is missing or too long.");
  }
  const url = assertSafeHttpsUrl(endpoint, { allowedHost: isAllowedPushHost });
  if (url.port !== "") throw new UnsafeUrlError("Push endpoints can't name a port.");
  return url;
}

/**
 * Topic header: the first 22 characters of base64url(SHA-256(id)). A newer
 * push with the same topic replaces an undelivered older one. Push services
 * allow at most 32 base64url characters.
 */
export async function pushTopic(id: string): Promise<string> {
  return base64UrlEncode(await sha256(utf8(id))).slice(0, 22);
}

export interface PushTarget extends PushSubscriptionKeys {
  endpoint: string;
}

export type PushUrgency = "very-low" | "low" | "normal" | "high";

export interface SendPushOptions {
  vapid: VapidKeys;
  /** Seconds the push service keeps an undelivered message. Default 12 h. */
  ttl?: number;
  topic?: string;
  urgency?: PushUrgency;
  timeoutMs?: number;
  /** Injected in tests. */
  fetch?: typeof fetch;
  /** Only for tests. */
  encryption?: EncryptPushOptions;
}

export type PushResult =
  | { status: "ok"; httpStatus: number }
  /** The subscription no longer exists (or can never be used): delete it. */
  | { status: "gone"; httpStatus: number | null; reason: string }
  | { status: "retryable"; httpStatus: number | null; reason: string }
  | { status: "error"; httpStatus: number | null; reason: string };

export const DEFAULT_PUSH_TTL_SECONDS = 12 * 60 * 60;
const DEFAULT_TIMEOUT_MS = 15_000;

/** Maps a push service HTTP status to what the caller should do. */
export function classifyPushStatus(httpStatus: number): PushResult {
  if (httpStatus >= 200 && httpStatus < 300) return { status: "ok", httpStatus };
  if (httpStatus === 404 || httpStatus === 410) return { status: "gone", httpStatus, reason: `HTTP ${httpStatus}` };
  if (httpStatus === 429 || httpStatus >= 500) return { status: "retryable", httpStatus, reason: `HTTP ${httpStatus}` };
  return { status: "error", httpStatus, reason: `HTTP ${httpStatus}` };
}

export async function sendPush(
  target: PushTarget,
  payload: string | Uint8Array,
  options: SendPushOptions,
): Promise<PushResult> {
  let url: URL;
  try {
    url = assertPushEndpoint(target.endpoint);
  } catch (err) {
    // A stored endpoint that fails the checks can never be sent to.
    return { status: "gone", httpStatus: null, reason: err instanceof Error ? err.message : "Blocked endpoint" };
  }

  let body: Uint8Array;
  let authorization: string;
  try {
    const plaintext = typeof payload === "string" ? utf8(payload) : payload;
    body = await encryptPushPayload(plaintext, target, options.encryption);
    authorization = await vapidAuthorizationHeader(url.toString(), options.vapid);
  } catch (err) {
    // Bad stored keys: the subscription is unusable.
    if (err instanceof Error && /p256dh|auth must|uncompressed|base64/i.test(err.message)) {
      return { status: "gone", httpStatus: null, reason: "Invalid subscription keys" };
    }
    return { status: "error", httpStatus: null, reason: err instanceof Error ? err.message : "Encryption failed" };
  }

  const headers: Record<string, string> = {
    Authorization: authorization,
    "Content-Encoding": "aes128gcm",
    "Content-Type": "application/octet-stream",
    TTL: String(Math.max(0, Math.floor(options.ttl ?? DEFAULT_PUSH_TTL_SECONDS))),
    Urgency: options.urgency ?? "normal",
  };
  if (options.topic) {
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(options.topic)) {
      return { status: "error", httpStatus: null, reason: "Invalid topic" };
    }
    headers.Topic = options.topic;
  }

  const fetchImpl = options.fetch ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url.toString(), {
      method: "POST",
      headers,
      body: toArrayBuffer(body),
      redirect: "manual",
      signal: controller.signal,
    });
    // Never follow a redirect to somewhere else.
    if (response.status >= 300 && response.status < 400) {
      return { status: "error", httpStatus: response.status, reason: "Push service redirected" };
    }
    // Drain the (small) body so the connection can be reused.
    await response.arrayBuffer().catch(() => undefined);
    return classifyPushStatus(response.status);
  } catch (err) {
    const reason = controller.signal.aborted ? "Timed out" : err instanceof Error ? err.name : "Network error";
    return { status: "retryable", httpStatus: null, reason };
  } finally {
    clearTimeout(timer);
  }
}
