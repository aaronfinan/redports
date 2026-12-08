export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeUrlError";
  }
}

export interface SafeFetchOptions {
  allowedHost?: (hostname: string) => boolean;
  maxBytes?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  headers?: HeadersInit;
  method?: string;
}

const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 30_000;

export function isRed61Hostname(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host.endsWith(".red61.com") ||
    host.endsWith(".red61.com.au") ||
    host.endsWith(".red61.co.uk") ||
    host === "red61.com" ||
    host === "red61.com.au" ||
    host === "red61.co.uk"
  );
}

export function assertSafeHttpsUrl(urlString: string, options?: { allowedHost?: (hostname: string) => boolean }): URL {
  let url: URL;
  try {
    url = new URL(urlString);
  } catch {
    throw new UnsafeUrlError("Invalid URL.");
  }

  if (url.protocol !== "https:") {
    throw new UnsafeUrlError("Only HTTPS URLs are allowed.");
  }

  if (url.username || url.password) {
    throw new UnsafeUrlError("Credentials in URLs are not allowed.");
  }

  const hostname = url.hostname.toLowerCase();
  if (isBlockedHostname(hostname)) {
    throw new UnsafeUrlError("Blocked destination.");
  }

  if (options?.allowedHost && !options.allowedHost(hostname)) {
    throw new UnsafeUrlError("Destination hostname is not allowed.");
  }

  return url;
}

function isBlockedHostname(hostname: string): boolean {
  if (!hostname) return true;
  if (hostname === "localhost" || hostname.endsWith(".localhost")) return true;
  if (hostname === "metadata.google.internal" || hostname.endsWith(".internal")) return true;

  if (/^\d+\.\d+\.\d+\.\d+$/.test(hostname)) {
    return isPrivateIpv4(hostname);
  }

  if (hostname.includes(":")) {
    return true;
  }

  return false;
}

function isPrivateIpv4(hostname: string): boolean {
  const parts = hostname.split(".").map(Number);
  const a = parts[0] ?? 0;
  const b = parts[1] ?? 0;
  if (a === 10) return true;
  if (a === 127) return true;
  if (a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

export async function fetchBoundedText(urlString: string, options: SafeFetchOptions = {}): Promise<string> {
  const url = assertSafeHttpsUrl(urlString, options);
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const signal = options.signal
    ? AbortSignal.any([options.signal, controller.signal])
    : controller.signal;

  try {
    const response = await fetch(url.toString(), {
      method: options.method ?? "GET",
      headers: options.headers,
      redirect: "manual",
      signal,
    });

    if (response.status >= 300 && response.status < 400) {
      throw new UnsafeUrlError("Redirects are not allowed.");
    }

    if (!response.ok) {
      throw new Red61HttpError(`HTTP ${response.status}`, response.status);
    }

    return readResponseTextBounded(response, maxBytes);
  } finally {
    clearTimeout(timeout);
  }
}

export class Red61HttpError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "Red61HttpError";
  }
}

async function readResponseBytesBounded(response: Response, maxBytes: number): Promise<Uint8Array> {
  if (!response.body) {
    return new Uint8Array();
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;

    total += value.byteLength;
    if (total > maxBytes) {
      throw new UnsafeUrlError("Response exceeded the maximum allowed size.");
    }

    chunks.push(value);
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return merged;
}

async function readResponseTextBounded(response: Response, maxBytes: number): Promise<string> {
  const merged = await readResponseBytesBounded(response, maxBytes);
  return new TextDecoder().decode(merged);
}

export async function fetchBoundedBlob(urlString: string, options: SafeFetchOptions = {}): Promise<Blob> {
  const url = assertSafeHttpsUrl(urlString, options);
  const maxBytes = options.maxBytes ?? 10 * 1024 * 1024;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const signal = options.signal
    ? AbortSignal.any([options.signal, controller.signal])
    : controller.signal;

  try {
    const response = await fetch(url.toString(), {
      method: options.method ?? "GET",
      headers: options.headers,
      redirect: "manual",
      signal,
    });

    if (response.status >= 300 && response.status < 400) {
      throw new UnsafeUrlError("Redirects are not allowed.");
    }

    if (!response.ok) {
      throw new UnsafeUrlError(`Failed to fetch resource: HTTP ${response.status}`);
    }

    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.startsWith("image/")) {
      throw new UnsafeUrlError("Resource must be an image.");
    }

    const bytes = await readResponseBytesBounded(response, maxBytes);
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return new Blob([copy], {
      type: contentType.split(";")[0]?.trim() || "application/octet-stream",
    });
  } finally {
    clearTimeout(timeout);
  }
}
