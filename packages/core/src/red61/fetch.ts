import { fetchBoundedText, isRed61Hostname, Red61HttpError, UnsafeUrlError } from "../safe-fetch.js";

/**
 * Fetch the Red61 report HTML over HTTP Basic Auth. Uses the standard fetch
 * API so it runs unmodified on Cloudflare Workers.
 */
export class Red61FetchError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
    /**
     * True when the link itself was refused before or while fetching (not
     * HTTPS, off the Red61 allow-list, a redirect, an oversized response).
     * A retry can't fix it, unlike a network error, which also has no status.
     */
    public readonly unsafeUrl = false,
  ) {
    super(message);
    this.name = "Red61FetchError";
  }
}

export async function fetchRed61Report(
  shareableLink: string,
  username: string,
  password: string,
  init?: { signal?: AbortSignal },
): Promise<string> {
  // Red61 reports are served on the default HTTPS port. The URL parser drops
  // an explicit ":443", so any port left is non-standard: refuse it.
  let port: string;
  try {
    port = new URL(shareableLink).port;
  } catch {
    throw new Red61FetchError("Invalid URL.", undefined, true);
  }
  if (port !== "") {
    throw new Red61FetchError("Red61 links can't use a custom port.", undefined, true);
  }

  const credentials = base64Encode(`${username}:${password}`);

  try {
    return await fetchBoundedText(shareableLink, {
      allowedHost: isRed61Hostname,
      headers: { Authorization: `Basic ${credentials}` },
      signal: init?.signal,
      maxBytes: 5 * 1024 * 1024,
      timeoutMs: 30_000,
    });
  } catch (error) {
    if (error instanceof Red61HttpError) {
      throw new Red61FetchError(`Failed to fetch report: ${error.message}`, error.status);
    }
    if (error instanceof UnsafeUrlError) {
      throw new Red61FetchError(error.message, undefined, true);
    }
    throw new Red61FetchError(
      `Network error fetching Red61 report: ${(error as Error).message}`,
    );
  }
}

function base64Encode(value: string): string {
  // btoa is global on both Cloudflare Workers and Node 18+, but expects a
  // "binary string" (one char per byte), so UTF-8 encode first.
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
