/**
 * AES-256-GCM encryption for Red61 credentials at rest, using WebCrypto so
 * it runs unmodified on Cloudflare Workers and Node 20+.
 *
 * The encryption key (CRED_ENCRYPTION_KEY) is a 32-byte key, base64-encoded,
 * stored as a Cloudflare secret - generate with:
 *   openssl rand -base64 32
 *
 * Ciphertext layout (base64 of the concatenated bytes): 12-byte IV || AES-GCM
 * output (ciphertext + 16-byte auth tag). Each encryption uses a fresh
 * random IV, so encrypting the same plaintext twice yields different output.
 *
 * v2 format: "v2:" + the same layout, with the report id bound as AES-GCM
 * additional data. Legacy (unprefixed) values are still decrypted.
 */

const IV_LENGTH_BYTES = 12;

async function importKey(base64Key: string): Promise<CryptoKey> {
  const raw = base64ToBytes(base64Key);
  if (raw.byteLength !== 32) {
    throw new Error(
      `CRED_ENCRYPTION_KEY must decode to 32 bytes, got ${raw.byteLength}. Generate one with: openssl rand -base64 32`,
    );
  }
  return crypto.subtle.importKey("raw", raw as BufferSource, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
}

function aesGcmParams(iv: Uint8Array, context: string | undefined) {
  return context === undefined
    ? { name: "AES-GCM", iv: iv as BufferSource }
    : { name: "AES-GCM", iv: iv as BufferSource, additionalData: new TextEncoder().encode(context) as BufferSource };
}

/** Prefix of ciphertext bound to a context (AES-GCM additional data). */
export const CIPHERTEXT_V2_PREFIX = "v2:";

/**
 * Encrypt a secret. With a `context` (the report id), the output is
 * `v2:` + base64(IV || ciphertext+tag) and the context is authenticated as
 * AES-GCM additional data, so the ciphertext can't be moved to another row.
 * Without a context, the legacy unprefixed format is produced.
 */
export async function encryptSecret(
  plaintext: string,
  base64Key: string,
  context?: string,
): Promise<string> {
  const key = await importKey(base64Key);
  const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH_BYTES));
  const encoded = new TextEncoder().encode(plaintext);
  const ciphertext = await crypto.subtle.encrypt(aesGcmParams(iv, context), key, encoded);

  const combined = new Uint8Array(iv.byteLength + ciphertext.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(ciphertext), iv.byteLength);
  const body = bytesToBase64(combined);
  return context !== undefined ? `${CIPHERTEXT_V2_PREFIX}${body}` : body;
}

/**
 * Decrypt a secret. `v2:` ciphertext requires the same `context` it was
 * encrypted with (throws if missing or different). Legacy ciphertext ignores
 * the context.
 */
export async function decryptSecret(
  encoded: string,
  base64Key: string,
  context?: string,
): Promise<string> {
  const isV2 = encoded.startsWith(CIPHERTEXT_V2_PREFIX);
  if (isV2 && context === undefined) {
    throw new Error("decryptSecret: v2 ciphertext requires a context");
  }
  const key = await importKey(base64Key);
  const combined = base64ToBytes(isV2 ? encoded.slice(CIPHERTEXT_V2_PREFIX.length) : encoded);
  const iv = combined.slice(0, IV_LENGTH_BYTES);
  const ciphertext = combined.slice(IV_LENGTH_BYTES);
  const plaintext = await crypto.subtle.decrypt(aesGcmParams(iv, isV2 ? context : undefined), key, ciphertext);
  return new TextDecoder().decode(plaintext);
}

/** True for ciphertext in the old unbound format (no `v2:` prefix). */
export function isLegacyCiphertext(encoded: string): boolean {
  return !encoded.startsWith(CIPHERTEXT_V2_PREFIX);
}

/** SHA-256 hex digest, used for single-use tokens (Telegram link tokens) - never store the raw token. */
export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  // btoa is available in both Workers and Node 20+.
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}
