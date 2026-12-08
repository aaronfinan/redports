#!/usr/bin/env node
// Generates a VAPID (RFC 8292) P-256 key pair for Web Push, in the format
// every Web Push tool uses: base64url uncompressed public key (65 bytes) and
// base64url private scalar (32 bytes). Run once: node scripts/generate-vapid-keys.mjs
//
//   PUBLIC_VAPID_PUBLIC_KEY  -> apps/web build environment (.env / build settings)
//   VAPID_PUBLIC_KEY         -> apps/ingest (same value)
//   VAPID_PRIVATE_KEY        -> apps/ingest secret only. Never put it anywhere else.

const { subtle } = globalThis.crypto;
const pair = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const raw = new Uint8Array(await subtle.exportKey("raw", pair.publicKey));
const jwk = await subtle.exportKey("jwk", pair.privateKey);
const b64url = (bytes) => Buffer.from(bytes).toString("base64url");

console.log(`PUBLIC_VAPID_PUBLIC_KEY=${b64url(raw)}`);
console.log(`VAPID_PUBLIC_KEY=${b64url(raw)}`);
console.log(`VAPID_PRIVATE_KEY=${jwk.d}`);
