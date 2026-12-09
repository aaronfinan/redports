import { describe, expect, it } from "vitest";
import {
  base64UrlDecode,
  base64UrlEncode,
  concatBytes,
  createVapidJwt,
  encryptPushPayload,
  hmacSha256,
  p256PointToJwkCoordinates,
  toArrayBuffer,
  utf8,
  vapidAuthorizationHeader,
  vapidKeyId,
  VAPID_JWT_TTL_SECONDS,
} from "../src/push/index.js";

// RFC 8291 appendix A (the body is 144 bytes: 192 base64url characters).
const RFC = {
  plaintext: "When I grow up, I want to be a watermelon",
  asPublic: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  asPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  uaPublic: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  uaPrivate: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  authSecret: "BTBZMqHH6r4Tts7J_aSIgg",
  body:
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

/** Receiver-side decryption (what the browser does), for round trips. */
async function decrypt(body: Uint8Array, uaPublic: Uint8Array, uaPrivateJwk: JsonWebKey, authSecret: Uint8Array) {
  const salt = body.slice(0, 16);
  const idLength = body[20]!;
  const asPublic = body.slice(21, 21 + idLength);
  const ciphertext = body.slice(21 + idLength);
  const ecdh = { name: "ECDH", namedCurve: "P-256" };
  const priv = await crypto.subtle.importKey("jwk", uaPrivateJwk, ecdh, false, ["deriveBits"]);
  const pub = await crypto.subtle.importKey("raw", toArrayBuffer(asPublic), ecdh, true, []);
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: pub }, priv, 256));
  const hkdf = async (s: Uint8Array, ikm: Uint8Array, info: Uint8Array, len: number) =>
    (await hmacSha256(await hmacSha256(s, ikm), concatBytes(info, new Uint8Array([1])))).slice(0, len);
  const ikm = await hkdf(authSecret, secret, concatBytes(utf8("WebPush: info\0"), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, utf8("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, utf8("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", toArrayBuffer(cek), "AES-GCM", false, ["decrypt"]);
  const plain = new Uint8Array(
    await crypto.subtle.decrypt({ name: "AES-GCM", iv: toArrayBuffer(nonce) }, key, toArrayBuffer(ciphertext)),
  );
  // RFC 8188: strip trailing zero padding, then the 0x02 delimiter.
  let end = plain.length - 1;
  while (end >= 0 && plain[end] === 0) end--;
  expect(plain[end]).toBe(2);
  return new TextDecoder().decode(plain.slice(0, end));
}

describe("encryptPushPayload (RFC 8291)", () => {
  it("matches the RFC 8291 appendix A test vector", async () => {
    const body = await encryptPushPayload(
      utf8(RFC.plaintext),
      { p256dh: RFC.uaPublic, auth: RFC.authSecret },
      {
        salt: base64UrlDecode(RFC.salt),
        senderKeys: { publicKey: base64UrlDecode(RFC.asPublic), privateKey: base64UrlDecode(RFC.asPrivate) },
        padToMultipleOf: 0,
      },
    );
    expect(RFC.body).toHaveLength(192);
    expect(body.byteLength).toBe(144);
    expect(base64UrlEncode(body)).toBe(RFC.body);
  });

  it("round-trips with a fresh sender key and salt", async () => {
    const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
      "deriveBits",
    ])) as CryptoKeyPair;
    const uaPublic = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
    const uaJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
    const auth = crypto.getRandomValues(new Uint8Array(16));
    const message = JSON.stringify({ hello: "world", n: 1284 });

    const first = await encryptPushPayload(utf8(message), { p256dh: base64UrlEncode(uaPublic), auth: base64UrlEncode(auth) });
    const second = await encryptPushPayload(utf8(message), { p256dh: base64UrlEncode(uaPublic), auth: base64UrlEncode(auth) });
    expect(base64UrlEncode(first)).not.toBe(base64UrlEncode(second));
    expect(await decrypt(first, uaPublic, uaJwk, auth)).toBe(message);
    // Header: 4096 record size, 65-byte key id.
    expect(new DataView(first.buffer, first.byteOffset).getUint32(16)).toBe(4096);
    expect(first[20]).toBe(65);
  });

  it("pads every payload to a fixed-size bucket that the receiver strips", async () => {
    const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
      "deriveBits",
    ])) as CryptoKeyPair;
    const uaPublic = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
    const uaJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
    const auth = crypto.getRandomValues(new Uint8Array(16));
    const keys = { p256dh: base64UrlEncode(uaPublic), auth: base64UrlEncode(auth) };
    const overhead = 16 + 4 + 1 + 65 + 16; // header + key id + tag

    const short = await encryptPushPayload(utf8("hi"), keys);
    const longer = await encryptPushPayload(utf8("x".repeat(900)), keys);
    expect(short.byteLength).toBe(1024 + overhead);
    expect(longer.byteLength).toBe(short.byteLength);
    expect(await decrypt(short, uaPublic, uaJwk, auth)).toBe("hi");
    expect(await decrypt(longer, uaPublic, uaJwk, auth)).toBe("x".repeat(900));

    // A payload ending in NUL bytes survives: only zeros after the 0x02 are padding.
    const nulTail = await encryptPushPayload(utf8("a\0\0"), keys);
    expect(await decrypt(nulTail, uaPublic, uaJwk, auth)).toBe("a\0\0");

    expect((await encryptPushPayload(utf8("y".repeat(1500)), keys)).byteLength).toBe(2048 + overhead);

    // The largest payload push/payload.ts allows still fits in 4096 bytes.
    const max = await encryptPushPayload(new Uint8Array(3072).fill(0x41), keys);
    expect(max.byteLength).toBeLessThanOrEqual(4096);
    expect(await decrypt(max, uaPublic, uaJwk, auth)).toBe("A".repeat(3072));

    // Padding off: just plaintext + delimiter.
    expect((await encryptPushPayload(utf8("hi"), keys, { padToMultipleOf: 0 })).byteLength).toBe(3 + overhead);
  });

  it("rejects malformed subscription keys", async () => {
    await expect(encryptPushPayload(utf8("x"), { p256dh: "AAAA", auth: RFC.authSecret })).rejects.toThrow(/p256dh/);
    await expect(encryptPushPayload(utf8("x"), { p256dh: RFC.uaPublic, auth: "AAAA" })).rejects.toThrow(/auth/);
  });

  it("refuses a payload too large for one record", async () => {
    await expect(
      encryptPushPayload(new Uint8Array(4090), { p256dh: RFC.uaPublic, auth: RFC.authSecret }),
    ).rejects.toThrow(/too large/);
  });
});

describe("VAPID (RFC 8292)", () => {
  async function keys() {
    const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
      "sign",
      "verify",
    ])) as CryptoKeyPair;
    const publicKey = base64UrlEncode(new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer));
    const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
    return { publicKey, privateKey: jwk.d!, subject: "mailto:support@redports.app", verifyKey: pair.publicKey };
  }

  it("signs an ES256 JWT for the push service origin with a 12 h expiry", async () => {
    const k = await keys();
    const now = new Date("2026-12-08T10:00:00Z");
    const jwt = await createVapidJwt("https://web.push.apple.com/QGuQyavXutnMfeNr?x=1", k, now);
    const [header, claims, signature] = jwt.split(".");
    expect(JSON.parse(new TextDecoder().decode(base64UrlDecode(header!)))).toEqual({ typ: "JWT", alg: "ES256" });
    const body = JSON.parse(new TextDecoder().decode(base64UrlDecode(claims!)));
    expect(body).toEqual({
      aud: "https://web.push.apple.com",
      exp: Math.floor(now.getTime() / 1000) + VAPID_JWT_TTL_SECONDS,
      sub: "mailto:support@redports.app",
    });
    expect(VAPID_JWT_TTL_SECONDS).toBeLessThanOrEqual(24 * 60 * 60);
    const sig = base64UrlDecode(signature!);
    expect(sig.byteLength).toBe(64);
    const valid = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      k.verifyKey,
      toArrayBuffer(sig),
      toArrayBuffer(utf8(`${header}.${claims}`)),
    );
    expect(valid).toBe(true);
  });

  it("builds the vapid Authorization header with the public key", async () => {
    const k = await keys();
    const header = await vapidAuthorizationHeader("https://fcm.googleapis.com/fcm/send/abc", k);
    expect(header).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=/);
    expect(header.endsWith(`k=${k.publicKey}`)).toBe(true);
  });

  it("rejects a subject that isn't mailto: or https:", async () => {
    const k = await keys();
    await expect(createVapidJwt("https://fcm.googleapis.com/x", { ...k, subject: "support@redports.app" })).rejects.toThrow(
      /subject/,
    );
  });

  it("derives a short stable key id", async () => {
    const k = await keys();
    const id = await vapidKeyId(k.publicKey);
    expect(id).toHaveLength(16);
    expect(await vapidKeyId(k.publicKey)).toBe(id);
  });

  it("splits a public key into JWK coordinates", () => {
    const { x, y } = p256PointToJwkCoordinates(base64UrlDecode(RFC.uaPublic));
    expect(base64UrlDecode(x).byteLength).toBe(32);
    expect(base64UrlDecode(y).byteLength).toBe(32);
    expect(() => p256PointToJwkCoordinates(new Uint8Array(33))).toThrow();
  });
});
