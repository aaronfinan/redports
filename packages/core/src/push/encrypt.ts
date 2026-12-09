/**
 * RFC 8291 message encryption for Web Push, using the RFC 8188
 * "aes128gcm" content coding. Web Crypto only, so it runs on Cloudflare
 * Workers and Node 20+.
 *
 * The whole payload goes in one record (push services cap payloads at
 * 4 KB), so there is no record splitting: plaintext || 0x02 || zero padding,
 * then AES-GCM. The padding (RFC 8188 section 2) rounds the record up to a
 * multiple of PUSH_PADDING_BLOCK_BYTES, so the push service and anyone on the
 * wire see one of a few fixed sizes rather than the length of the payload
 * (which would hint at the figures in it).
 */

import {
  base64UrlDecode,
  base64UrlEncode,
  concatBytes,
  hmacSha256,
  p256PointToJwkCoordinates,
  toArrayBuffer,
  utf8,
} from "./bytes.js";

/** The keys a browser hands out with a PushSubscription. */
export interface PushSubscriptionKeys {
  /** base64url uncompressed P-256 point (65 bytes). */
  p256dh: string;
  /** base64url 16-byte authentication secret. */
  auth: string;
}

export interface EncryptPushOptions {
  /** Only for tests: a fixed 16-byte salt (RFC 8291 appendix A). */
  salt?: Uint8Array;
  /** Only for tests: a fixed sender key pair instead of a fresh one. */
  senderKeys?: { publicKey: Uint8Array; privateKey: Uint8Array };
  /** RFC 8188 record size written to the header. Default 4096. */
  recordSize?: number;
  /**
   * Pad the record (plaintext + delimiter) up to a multiple of this many
   * bytes. Default PUSH_PADDING_BLOCK_BYTES. 0 turns padding off (only the
   * RFC 8291 test vector needs that).
   */
  padToMultipleOf?: number;
}

/** Records are padded up to a multiple of this (see the module comment). */
export const PUSH_PADDING_BLOCK_BYTES = 1024;
/** Push services accept at most 4096 bytes of encrypted body. */
const MAX_PUSH_BODY_BYTES = 4096;
const RECORD_SIZE = 4096;
const TAG_LENGTH = 16;
const ECDH = { name: "ECDH", namedCurve: "P-256" } as const;

async function senderKeyPair(
  options: EncryptPushOptions,
): Promise<{ publicKey: Uint8Array; privateKey: CryptoKey }> {
  if (options.senderKeys) {
    const { x, y } = p256PointToJwkCoordinates(options.senderKeys.publicKey);
    const privateKey = await crypto.subtle.importKey(
      "jwk",
      { kty: "EC", crv: "P-256", x, y, d: base64UrlEncode(options.senderKeys.privateKey), ext: true },
      ECDH,
      false,
      ["deriveBits"],
    );
    return { publicKey: options.senderKeys.publicKey, privateKey };
  }
  const pair = (await crypto.subtle.generateKey(ECDH, true, ["deriveBits"])) as CryptoKeyPair;
  const publicKey = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
  return { publicKey, privateKey: pair.privateKey };
}

/** HKDF-SHA-256 with one output block (every output here is ≤ 32 bytes). */
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
  const prk = await hmacSha256(salt, ikm);
  const okm = await hmacSha256(prk, concatBytes(info, new Uint8Array([1])));
  return okm.slice(0, length);
}

/** Checks a subscription's keys decode to the right shapes. */
export function decodeSubscriptionKeys(keys: PushSubscriptionKeys): { receiverPublic: Uint8Array; authSecret: Uint8Array } {
  const receiverPublic = base64UrlDecode(keys.p256dh);
  const authSecret = base64UrlDecode(keys.auth);
  if (receiverPublic.byteLength !== 65 || receiverPublic[0] !== 0x04) {
    throw new Error("p256dh must be a 65-byte uncompressed P-256 point.");
  }
  if (authSecret.byteLength !== 16) throw new Error("auth must be 16 bytes.");
  return { receiverPublic, authSecret };
}

/** Encrypts `plaintext` for one subscription; returns the full request body. */
export async function encryptPushPayload(
  plaintext: Uint8Array,
  keys: PushSubscriptionKeys,
  options: EncryptPushOptions = {},
): Promise<Uint8Array> {
  const { receiverPublic, authSecret } = decodeSubscriptionKeys(keys);
  const recordSize = options.recordSize ?? RECORD_SIZE;
  if (plaintext.byteLength + 1 + TAG_LENGTH > recordSize) {
    throw new Error("Push payload is too large for one record.");
  }

  const salt = options.salt ?? crypto.getRandomValues(new Uint8Array(16));
  if (salt.byteLength !== 16) throw new Error("Salt must be 16 bytes.");

  const sender = await senderKeyPair(options);
  const receiverKey = await crypto.subtle.importKey("raw", toArrayBuffer(receiverPublic), ECDH, true, []);
  // `public` is the Web Crypto name; older Workers type definitions call it
  // `$public`. Passing both works everywhere.
  const ecdhParams = { name: "ECDH", public: receiverKey, $public: receiverKey };
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      ecdhParams as unknown as Parameters<typeof crypto.subtle.deriveBits>[0],
      sender.privateKey,
      256,
    ),
  );

  // RFC 8291 section 3.4: combine the ECDH secret with the auth secret.
  const keyInfo = concatBytes(utf8("WebPush: info\0"), receiverPublic, sender.publicKey);
  const ikm = await hkdf(authSecret, ecdhSecret, keyInfo, 32);

  // RFC 8188 section 2.2/2.3: content-encryption key and nonce.
  const cek = await hkdf(salt, ikm, utf8("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, utf8("Content-Encoding: nonce\0"), 12);

  const aesKey = await crypto.subtle.importKey("raw", toArrayBuffer(cek), { name: "AES-GCM" }, false, ["encrypt"]);
  // 0x02 marks the last (only) record; zero bytes after it are padding.
  const headerLength = 16 + 4 + 1 + sender.publicKey.byteLength;
  const record = new Uint8Array(
    paddedRecordLength(plaintext.byteLength + 1, options.padToMultipleOf ?? PUSH_PADDING_BLOCK_BYTES, {
      recordSize,
      headerLength,
    }),
  );
  record.set(plaintext, 0);
  record[plaintext.byteLength] = 2;
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: toArrayBuffer(nonce), tagLength: 128 },
      aesKey,
      toArrayBuffer(record),
    ),
  );

  const header = new Uint8Array(16 + 4 + 1);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, recordSize, false);
  header[20] = sender.publicKey.byteLength;
  return concatBytes(header, sender.publicKey, ciphertext);
}

/**
 * The padded record length for an unpadded record of `minimum` bytes
 * (plaintext + delimiter): the next multiple of `block`, capped so the
 * record still fits the record size and the whole body stays within the
 * push services' 4096 bytes. Never shorter than `minimum`.
 */
export function paddedRecordLength(
  minimum: number,
  block: number,
  limits: { recordSize: number; headerLength: number },
): number {
  if (!(block > 0)) return minimum;
  const cap = Math.min(limits.recordSize - TAG_LENGTH, MAX_PUSH_BODY_BYTES - limits.headerLength - TAG_LENGTH);
  const rounded = Math.ceil(minimum / block) * block;
  return Math.max(minimum, Math.min(rounded, cap));
}
