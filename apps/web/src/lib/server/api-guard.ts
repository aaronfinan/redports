/**
 * Checks shared by the JSON /api/* routes the browser calls:
 * same-origin only (Sec-Fetch-Site), JSON bodies only, small bodies only.
 * No CORS headers are ever sent, so other sites can't read responses.
 */

export const MAX_JSON_BODY_BYTES = 4096;

export type GuardFailure = { status: number; message: string };

function isSameOrigin(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site !== null) return site === "same-origin";
  // Older browsers don't send Sec-Fetch-Site; fall back to an exact Origin match.
  const origin = request.headers.get("origin");
  return origin !== null && origin === new URL(request.url).origin;
}

export function checkSameOriginJson(request: Request): GuardFailure | null {
  if (!isSameOrigin(request)) {
    return { status: 403, message: "Requests must come from Redports." };
  }
  const contentType = request.headers.get("content-type") ?? "";
  if (!/^application\/json\s*(;|$)/i.test(contentType)) {
    return { status: 415, message: "Send JSON." };
  }
  const length = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(length) && length > MAX_JSON_BODY_BYTES) {
    return { status: 413, message: "Request too large." };
  }
  return null;
}

/**
 * Reads the body as UTF-8, stopping as soon as it passes `maxBytes`.
 * Returns null when it's too large, so a huge body is never buffered whole.
 */
export async function readBodyCapped(request: Request, maxBytes = MAX_JSON_BODY_BYTES): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

/** Parses a JSON object body, or returns null. Caps the size in bytes even without Content-Length. */
export async function readJsonObject(request: Request): Promise<Record<string, unknown> | null> {
  const text = await readBodyCapped(request);
  if (text === null) return null;
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
