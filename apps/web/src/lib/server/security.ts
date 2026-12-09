/**
 * Request-level security helpers used by hooks.server.ts. Kept free of
 * SvelteKit runtime imports so they can be unit tested directly.
 */

/** Paths whose pages and `__data.json` responses must never be cached or restored from cache. */
export const PRIVATE_PATH_PREFIXES = ["/dashboard", "/onboarding", "/admin", "/tip", "/two-factor"] as const;

export const PRIVATE_CACHE_CONTROL = "no-store, private";

export const GENERIC_ERROR_MESSAGE = "Something went wrong. Try again in a moment.";

/**
 * `event.url.pathname` as SvelteKit routes it. The raw pathname keeps
 * percent-encoding, so `/%64ashboard` would slip past a plain prefix check
 * while SvelteKit (which decodes before matching) still serves /dashboard.
 * Decoded the same way SvelteKit does (`%25` stays encoded). Returns null
 * for a malformed encoding; callers treat that as protected.
 */
export function decodePathname(pathname: string): string | null {
  try {
    return pathname.split("%25").map(decodeURI).join("%25");
  } catch {
    return null;
  }
}

export function isPrivatePath(pathname: string): boolean {
  const decoded = decodePathname(pathname);
  if (decoded === null) return true;
  return PRIVATE_PATH_PREFIXES.some((prefix) => decoded === prefix || decoded.startsWith(`${prefix}/`));
}

const REQUEST_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;

/**
 * Cloudflare's `cf-ray` identifies the request in Workers logs and in the
 * edge's own logs, so prefer it. Fall back to a random ID (local dev).
 */
export function requestIdFrom(headers: Headers): string {
  const ray = headers.get("cf-ray");
  if (ray && REQUEST_ID_PATTERN.test(ray)) return ray;
  return crypto.randomUUID();
}

const ERROR_NAME_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$.]{0,63}$/;

/**
 * The class name of a thrown value, and nothing else. Error messages are
 * deliberately dropped: PostgREST errors can echo row contents ("Failing row
 * contains ..."), which would put credentials, shareable links or sales
 * figures into Workers Observability.
 */
export function errorClassName(error: unknown): string {
  if (error === null) return "null";
  if (typeof error !== "object" && typeof error !== "function") return typeof error;

  const constructorName = (error as { constructor?: { name?: unknown } }).constructor?.name;
  const name =
    typeof constructorName === "string" && constructorName && constructorName !== "Object"
      ? constructorName
      : (error as { name?: unknown }).name;

  return typeof name === "string" && ERROR_NAME_PATTERN.test(name) ? name : "UnknownError";
}

export interface SanitizedErrorLog {
  level: "error";
  event: "unhandled_error";
  errorClass: string;
  status: number;
  routeId: string | null;
  requestId: string;
}

export function sanitizedErrorLog(input: {
  error: unknown;
  status: number;
  routeId: string | null;
  requestId: string;
}): SanitizedErrorLog {
  return {
    level: "error",
    event: "unhandled_error",
    errorClass: errorClassName(input.error),
    status: input.status,
    routeId: input.routeId,
    requestId: input.requestId,
  };
}

export const BASELINE_CSP = "frame-ancestors 'none'; base-uri 'self'; form-action 'self'";

/**
 * Trusted Types, report-only: browsers log DOM injection sinks used with
 * plain strings to the console without blocking anything, so the app can be
 * checked before the policy is enforced.
 */
export const TRUSTED_TYPES_REPORT_ONLY = "require-trusted-types-for 'script'";

function isHtml(headers: Headers): boolean {
  return /^text\/html\b/i.test(headers.get("content-type") ?? "");
}

/**
 * Headers every response gets, redirects included. Pages already carry their
 * full policy from kit.csp; anything else keeps the baseline CSP. HTML also
 * gets a report-only Trusted Types policy. Signed-in paths (checked after
 * decoding, see decodePathname) are never cached, so the back button can't show account data after
 * sign-out.
 */
export function applySecurityHeaders(headers: Headers, pathname: string): void {
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  // No sign-in or payment flow uses popups (all redirects), so no other
  // window needs a handle on Redports pages.
  headers.set("Cross-Origin-Opener-Policy", "same-origin");
  if (!headers.has("Content-Security-Policy")) {
    headers.set("Content-Security-Policy", BASELINE_CSP);
  }
  if (isHtml(headers) && !headers.has("Content-Security-Policy-Report-Only")) {
    headers.set("Content-Security-Policy-Report-Only", TRUSTED_TYPES_REPORT_ONLY);
  }
  if (isPrivatePath(pathname)) {
    headers.set("Cache-Control", PRIVATE_CACHE_CONTROL);
    headers.append("Vary", "Cookie");
  }
}

/**
 * A redirect built inside a handle hook. Thrown `redirect()`s skip the rest
 * of the hook chain (and so the security headers); this is returned
 * instead. `__data.json` requests get SvelteKit's JSON redirect shape so
 * client-side navigation follows it. `setCookies` are Set-Cookie values the
 * request already produced (e.g. a refreshed or cleared session), which
 * SvelteKit only adds to responses that went through `resolve`.
 */
export function hookRedirect(input: {
  location: string;
  pathname: string;
  isDataRequest: boolean;
  setCookies?: readonly string[];
}): Response {
  const response = input.isDataRequest
    ? new Response(JSON.stringify({ type: "redirect", location: input.location }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    : new Response(null, { status: 303, headers: { location: input.location } });
  for (const cookie of input.setCookies ?? []) {
    response.headers.append("set-cookie", cookie);
  }
  applySecurityHeaders(response.headers, input.pathname);
  return response;
}
