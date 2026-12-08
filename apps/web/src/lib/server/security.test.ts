import { describe, expect, it } from "vitest";
import {
  applySecurityHeaders,
  BASELINE_CSP,
  errorClassName,
  hookRedirect,
  PRIVATE_CACHE_CONTROL,
  isPrivatePath,
  requestIdFrom,
  sanitizedErrorLog,
} from "./security";

describe("errorClassName", () => {
  it("uses the class name of Error subclasses", () => {
    class PostgrestLikeError extends Error {}
    expect(errorClassName(new PostgrestLikeError("Failing row contains (secret)"))).toBe("PostgrestLikeError");
    expect(errorClassName(new TypeError("x"))).toBe("TypeError");
  });

  it("falls back to the name of plain error objects", () => {
    expect(errorClassName({ name: "AuthApiError", message: "leak" })).toBe("AuthApiError");
  });

  it("never returns free text", () => {
    expect(errorClassName({ name: "Failing row contains (a, b)" })).toBe("UnknownError");
    expect(errorClassName("a thrown string with figures 1234")).toBe("string");
    expect(errorClassName(null)).toBe("null");
    expect(errorClassName(undefined)).toBe("undefined");
  });
});

describe("sanitizedErrorLog", () => {
  it("contains only the class, status, route and request ID", () => {
    const error = new Error('Failing row contains (red61-password-cipher, https://example.red61.co.uk/secret)');
    const log = sanitizedErrorLog({ error, status: 500, routeId: "/dashboard/reports/[id]", requestId: "abc-123" });

    expect(log).toEqual({
      level: "error",
      event: "unhandled_error",
      errorClass: "Error",
      status: 500,
      routeId: "/dashboard/reports/[id]",
      requestId: "abc-123",
    });
    expect(JSON.stringify(log)).not.toContain("Failing row");
  });
});

describe("isPrivatePath", () => {
  it("covers signed-in pages and their data requests", () => {
    expect(isPrivatePath("/dashboard")).toBe(true);
    expect(isPrivatePath("/dashboard/__data.json")).toBe(true);
    expect(isPrivatePath("/dashboard/reports/abc/__data.json")).toBe(true);
    expect(isPrivatePath("/onboarding")).toBe(true);
    expect(isPrivatePath("/admin/users")).toBe(true);
    expect(isPrivatePath("/tip/thanks")).toBe(true);
  });

  it("leaves public pages cacheable", () => {
    expect(isPrivatePath("/")).toBe(false);
    expect(isPrivatePath("/pricing")).toBe(false);
    expect(isPrivatePath("/login")).toBe(false);
    expect(isPrivatePath("/dashboards-are-great")).toBe(false);
    expect(isPrivatePath("/tipping")).toBe(false);
  });
});

describe("requestIdFrom", () => {
  it("uses Cloudflare's ray ID", () => {
    expect(requestIdFrom(new Headers({ "cf-ray": "8f1c2d3e4f5a6b7c-LHR" }))).toBe("8f1c2d3e4f5a6b7c-LHR");
  });

  it("generates an ID when the header is missing or malformed", () => {
    expect(requestIdFrom(new Headers())).toMatch(/^[0-9a-f-]{36}$/);
    expect(requestIdFrom(new Headers({ "cf-ray": "<script>" }))).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("hookRedirect", () => {
  it("redirects pages with 303 and the security headers", () => {
    const response = hookRedirect({
      location: "/login?redirectTo=%2Fdashboard",
      pathname: "/dashboard",
      isDataRequest: false,
      setCookies: ["sb-token=; Path=/; Max-Age=0; HttpOnly"],
    });
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/login?redirectTo=%2Fdashboard");
    expect(response.headers.get("X-Frame-Options")).toBe("DENY");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(response.headers.get("Content-Security-Policy")).toBe(BASELINE_CSP);
    expect(response.headers.get("Cache-Control")).toBe(PRIVATE_CACHE_CONTROL);
    expect(response.headers.get("set-cookie")).toContain("sb-token=");
  });

  it("uses SvelteKit's JSON redirect for __data.json requests", async () => {
    const response = hookRedirect({ location: "/dashboard", pathname: "/login", isDataRequest: true });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ type: "redirect", location: "/dashboard" });
    expect(response.headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(response.headers.get("Cache-Control")).toBeNull();
  });
});

describe("applySecurityHeaders", () => {
  it("keeps a page's own CSP", () => {
    const headers = new Headers({ "Content-Security-Policy": "default-src 'self'" });
    applySecurityHeaders(headers, "/");
    expect(headers.get("Content-Security-Policy")).toBe("default-src 'self'");
  });
});
