/**
 * RFC 8292 VAPID: an ES256 JWT that proves the push comes from Redports'
 * application server, sent as `Authorization: vapid t=<jwt>, k=<public key>`.
 *
 * Keys use the format every Web Push tool prints: the public key is the
 * base64url uncompressed P-256 point (65 bytes), the private key the
 * base64url 32-byte scalar.
 */

import { base64UrlDecode, base64UrlEncode, p256PointToJwkCoordinates, sha256, toArrayBuffer, utf8 } from "./bytes.js";

export interface VapidKeys {
  publicKey: string;
  privateKey: string;
  /** `mailto:` or `https:` contact the push services can reach. */
  subject: string;
}

/** JWTs are valid for 12 hours (RFC 8292 caps it at 24). */
export const VAPID_JWT_TTL_SECONDS = 12 * 60 * 60;

const keyCache = new Map<string, Promise<CryptoKey>>();

function importSigningKey(keys: VapidKeys): Promise<CryptoKey> {
  const cacheKey = `${keys.publicKey}|${keys.privateKey}`;
  let pending = keyCache.get(cacheKey);
  if (!pending) {
    const point = base64UrlDecode(keys.publicKey);
    const d = base64UrlDecode(keys.privateKey);
    if (d.byteLength !== 32) throw new Error("VAPID private key must be 32 bytes (base64url).");
    const { x, y } = p256PointToJwkCoordinates(point);
    pending = crypto.subtle.importKey(
      "jwk",
      { kty: "EC", crv: "P-256", x, y, d: base64UrlEncode(d), ext: true },
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign"],
    );
    pending.catch(() => keyCache.delete(cacheKey));
    keyCache.set(cacheKey, pending);
  }
  return pending;
}

function audienceFor(endpoint: string): string {
  return new URL(endpoint).origin;
}

/** Signs the VAPID JWT for one push service origin. */
export async function createVapidJwt(
  endpoint: string,
  keys: VapidKeys,
  now: Date = new Date(),
): Promise<string> {
  if (!/^(mailto:|https:)/.test(keys.subject)) {
    throw new Error("VAPID subject must be a mailto: or https: URL.");
  }
  const header = base64UrlEncode(utf8(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = base64UrlEncode(
    utf8(
      JSON.stringify({
        aud: audienceFor(endpoint),
        exp: Math.floor(now.getTime() / 1000) + VAPID_JWT_TTL_SECONDS,
        sub: keys.subject,
      }),
    ),
  );
  const signingInput = `${header}.${claims}`;
  const key = await importSigningKey(keys);
  // Web Crypto returns the raw r || s (64 bytes), which is what JWS ES256 uses.
  const signature = new Uint8Array(
    await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, toArrayBuffer(utf8(signingInput))),
  );
  return `${signingInput}.${base64UrlEncode(signature)}`;
}

export async function vapidAuthorizationHeader(endpoint: string, keys: VapidKeys, now?: Date): Promise<string> {
  const jwt = await createVapidJwt(endpoint, keys, now);
  return `vapid t=${jwt}, k=${keys.publicKey}`;
}

/**
 * A short, stable ID for a VAPID public key, stored on each subscription so
 * a key rotation knows which key signed for which device.
 */
export async function vapidKeyId(publicKey: string): Promise<string> {
  const digest = await sha256(base64UrlDecode(publicKey));
  return base64UrlEncode(digest).slice(0, 16);
}
