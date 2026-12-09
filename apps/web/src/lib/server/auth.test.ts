import { describe, expect, it, vi } from "vitest";
import {
  accessTokenAal,
  hasVerifiedFactor,
  needsTwoFactorStepUp,
  parseSignOutScope,
  parseTotpCode,
  resolveAuthRedirect,
  routeAccess,
  sanitizeLocalRedirect,
  signOutUser,
  twoFactorStepUpPath,
  verifiedFactorOfType,
} from "./auth";
import { createSupabaseStub } from "./testing/supabase-stub";

function authStub() {
  const signOut = vi.fn(async () => ({ error: null }));
  return { supabase: { auth: { signOut } } as never, signOut };
}

describe("parseSignOutScope", () => {
  it("is global only when asked for exactly", () => {
    expect(parseSignOutScope("global")).toBe("global");
    expect(parseSignOutScope("local")).toBe("local");
    expect(parseSignOutScope("GLOBAL")).toBe("local");
    expect(parseSignOutScope(null)).toBe("local");
    expect(parseSignOutScope(undefined)).toBe("local");
  });
});

describe("signOutUser", () => {
  it("signs out this device only by default and leaves push subscriptions alone", async () => {
    const { supabase, signOut } = authStub();
    const getAdmin = vi.fn();
    await signOutUser({ supabase, scope: "local", userId: "user-1", getAdmin });
    expect(signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(getAdmin).not.toHaveBeenCalled();
  });

  it("signs out everywhere and deletes every push subscription for the user", async () => {
    const { supabase, signOut } = authStub();
    const admin = createSupabaseStub();
    await signOutUser({ supabase, scope: "global", userId: "user-1", getAdmin: () => admin.client });
    expect(signOut).toHaveBeenCalledWith({ scope: "global" });
    expect(admin.calls).toEqual([
      expect.objectContaining({ table: "push_subscriptions", op: "delete", filters: [["user_id", "user-1"]] }),
    ]);
  });

  it("still signs out when deleting subscriptions fails", async () => {
    const { supabase, signOut } = authStub();
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    await signOutUser({
      supabase,
      scope: "global",
      userId: "user-1",
      getAdmin: () => {
        throw new Error("missing env");
      },
    });
    const failing = createSupabaseStub(() => ({ data: null, error: { message: "boom" } }));
    await signOutUser({ supabase, scope: "global", userId: "user-1", getAdmin: () => failing.client });
    expect(signOut).toHaveBeenCalledTimes(2);
    expect(errorLog).toHaveBeenCalledTimes(2);
    errorLog.mockRestore();
  });

  it("skips the delete without a signed-in user", async () => {
    const { supabase, signOut } = authStub();
    const getAdmin = vi.fn();
    await signOutUser({ supabase, scope: "global", userId: null, getAdmin });
    expect(getAdmin).not.toHaveBeenCalled();
    expect(signOut).toHaveBeenCalledWith({ scope: "global" });
  });
});

describe("sanitizeLocalRedirect", () => {
  it("keeps same-origin paths with their query and hash", () => {
    expect(sanitizeLocalRedirect("/dashboard/reports/abc?tab=live#top")).toBe("/dashboard/reports/abc?tab=live#top");
    expect(sanitizeLocalRedirect("/dashboard/admin")).toBe("/dashboard/admin");
  });

  it("falls back for missing, absolute and protocol-relative targets", () => {
    expect(sanitizeLocalRedirect(null)).toBe("/dashboard");
    expect(sanitizeLocalRedirect("")).toBe("/dashboard");
    expect(sanitizeLocalRedirect("https://evil.com")).toBe("/dashboard");
    expect(sanitizeLocalRedirect("//evil.com")).toBe("/dashboard");
    expect(sanitizeLocalRedirect("/\\evil.com")).toBe("/dashboard");
    expect(sanitizeLocalRedirect("/foo\\bar")).toBe("/dashboard");
    expect(sanitizeLocalRedirect("/\tevil")).toBe("/dashboard");
  });

  it.each([
    "/..//evil.com",
    "/.//evil.com",
    "/%2e//evil.com",
    "/%2E//evil.com",
    "/%2e%2e//evil.com",
    "/a/..//evil.com",
    "/./..//evil.com/path?x=1",
  ])("rejects %s, which normalises to //evil.com", (payload) => {
    expect(sanitizeLocalRedirect(payload)).toBe("/dashboard");
    expect(sanitizeLocalRedirect(payload, "/onboarding")).toBe("/onboarding");
  });

  it("applies to resolveAuthRedirect too", () => {
    expect(resolveAuthRedirect("/..//evil.com", "https://redports.app")).toBe("/dashboard");
    expect(resolveAuthRedirect("https://redports.app/..//evil.com", "https://redports.app")).toBe("/dashboard");
    expect(resolveAuthRedirect("https://redports.app/dashboard", "https://redports.app")).toBe("/dashboard");
  });
});

function token(claims: Record<string, unknown>): string {
  const encode = (value: unknown) =>
    btoa(JSON.stringify(value)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  return `${encode({ alg: "HS256", typ: "JWT" })}.${encode(claims)}.signature`;
}

describe("accessTokenAal", () => {
  it("reads the aal claim", () => {
    expect(accessTokenAal(token({ sub: "u", aal: "aal2" }))).toBe("aal2");
    expect(accessTokenAal(token({ sub: "u", aal: "aal1" }))).toBe("aal1");
  });

  it("returns null for anything else", () => {
    expect(accessTokenAal(undefined)).toBeNull();
    expect(accessTokenAal("not-a-jwt")).toBeNull();
    expect(accessTokenAal("a.%%%.c")).toBeNull();
    expect(accessTokenAal(token({ sub: "u", aal: "aal3" }))).toBeNull();
  });
});

describe("needsTwoFactorStepUp", () => {
  const verified = { factors: [{ status: "verified", factor_type: "totp" }] };
  const unverified = { factors: [{ status: "unverified", factor_type: "totp" }] };

  it("is true for an AAL1 session on an account with a verified factor", () => {
    expect(needsTwoFactorStepUp({ access_token: token({ aal: "aal1" }) }, verified)).toBe(true);
    expect(needsTwoFactorStepUp({ access_token: "garbage" }, verified)).toBe(true);
  });

  it("is false once the code was entered, or without a verified factor", () => {
    expect(needsTwoFactorStepUp({ access_token: token({ aal: "aal2" }) }, verified)).toBe(false);
    expect(needsTwoFactorStepUp({ access_token: token({ aal: "aal1" }) }, unverified)).toBe(false);
    expect(needsTwoFactorStepUp({ access_token: token({ aal: "aal1" }) }, { factors: [] })).toBe(false);
    expect(needsTwoFactorStepUp(null, verified)).toBe(false);
    expect(hasVerifiedFactor(null)).toBe(false);
  });
});

describe("parseTotpCode", () => {
  it("accepts six digits, ignoring spaces", () => {
    expect(parseTotpCode("123456")).toBe("123456");
    expect(parseTotpCode(" 123 456 ")).toBe("123456");
  });

  it("rejects anything else", () => {
    expect(parseTotpCode(null)).toBeNull();
    expect(parseTotpCode("12345")).toBeNull();
    expect(parseTotpCode("1234567")).toBeNull();
    expect(parseTotpCode("12345a")).toBeNull();
  });
});

describe("twoFactorStepUpPath", () => {
  it("carries a sanitised destination", () => {
    expect(twoFactorStepUpPath("/dashboard/admin")).toBe("/two-factor?redirectTo=%2Fdashboard%2Fadmin");
    expect(twoFactorStepUpPath("/..//evil.com")).toBe("/two-factor?redirectTo=%2Fdashboard");
  });
});

describe("routeAccess", () => {
  const signedOut = { signedIn: false, needsStepUp: false };
  const signedIn = { signedIn: true, needsStepUp: false };
  const stepUp = { signedIn: true, needsStepUp: true };

  it("sends signed-out visitors of protected paths to log in", () => {
    expect(routeAccess("/dashboard", signedOut)).toEqual({
      kind: "redirect",
      location: "/login?redirectTo=%2Fdashboard",
    });
    expect(routeAccess("/two-factor", signedOut).kind).toBe("redirect");
    expect(routeAccess("/", signedOut)).toEqual({ kind: "continue" });
    expect(routeAccess("/login", signedOut)).toEqual({ kind: "continue" });
  });

  it.each(["/%64ashboard", "/%64ashboard/account", "/dashboar%64", "/%6Fnboarding", "/%61dmin", "/ti%70/thanks", "/two-%66actor"])(
    "guards the encoded path %s",
    (path) => {
      const access = routeAccess(path, signedOut);
      expect(access.kind).toBe("redirect");
      expect(access.kind === "redirect" && access.location.startsWith("/login?redirectTo=")).toBe(true);
    },
  );

  it("decodes the return path for the login redirect", () => {
    expect(routeAccess("/%64ashboard/account", signedOut)).toEqual({
      kind: "redirect",
      location: "/login?redirectTo=%2Fdashboard%2Faccount",
    });
  });

  it("treats a malformed encoding as protected", () => {
    expect(routeAccess("/%E0%A4%A", signedOut)).toEqual({
      kind: "redirect",
      location: "/login?redirectTo=%2Fdashboard",
    });
    expect(routeAccess("/%E0%A4%A", stepUp)).toEqual({
      kind: "redirect",
      location: "/two-factor?redirectTo=%2Fdashboard",
    });
  });

  it("sends signed-in users away from the log in and sign up pages", () => {
    expect(routeAccess("/login", signedIn)).toEqual({ kind: "redirect", location: "/dashboard" });
    expect(routeAccess("/%6Cogin", signedIn)).toEqual({ kind: "redirect", location: "/dashboard" });
    expect(routeAccess("/dashboard", signedIn)).toEqual({ kind: "continue" });
  });

  it("asks for the two-factor code before signed-in pages and APIs", () => {
    expect(routeAccess("/dashboard/reports", stepUp)).toEqual({
      kind: "redirect",
      location: "/two-factor?redirectTo=%2Fdashboard%2Freports",
    });
    expect(routeAccess("/%64ashboard", stepUp).kind).toBe("redirect");
    expect(routeAccess("/api/reports/abc/live", stepUp)).toEqual({ kind: "refuse" });
    expect(routeAccess("/%61pi/telegram/link", stepUp)).toEqual({ kind: "refuse" });
    expect(routeAccess("/api/reports/abc/live", signedIn)).toEqual({ kind: "continue" });
  });

  it("leaves the code page, sign-out and public pages reachable", () => {
    expect(routeAccess("/two-factor", stepUp)).toEqual({ kind: "continue" });
    expect(routeAccess("/auth/logout", stepUp)).toEqual({ kind: "continue" });
    expect(routeAccess("/reset-password", stepUp)).toEqual({ kind: "continue" });
    expect(routeAccess("/", stepUp)).toEqual({ kind: "continue" });
  });
});

describe("verifiedFactorOfType", () => {
  const user = {
    factors: [
      { id: "a", status: "unverified", factor_type: "webauthn" },
      { id: "b", status: "verified", factor_type: "totp" },
      { id: "c", status: "verified", factor_type: "webauthn" },
    ],
  };

  it("finds only verified factors of the type", () => {
    expect(verifiedFactorOfType(user, "totp")?.id).toBe("b");
    expect(verifiedFactorOfType(user, "webauthn")?.id).toBe("c");
    expect(verifiedFactorOfType({ factors: [user.factors[0]] }, "webauthn")).toBeNull();
    expect(verifiedFactorOfType(null, "totp")).toBeNull();
  });
});

describe("two-factor after a backup code", () => {
  // A password-only (AAL1) token: what the session still holds once a
  // backup code has removed the factors.
  const aal1 = { access_token: `x.${btoa(JSON.stringify({ aal: "aal1" }))}.y` };

  it("asks for a passkey like any other factor", () => {
    const passkeyOnly = { factors: [{ status: "verified", factor_type: "webauthn" }] };
    expect(needsTwoFactorStepUp(aal1, passkeyOnly)).toBe(true);
  });

  it("lets the AAL1 session through once no verified factor is left", () => {
    expect(needsTwoFactorStepUp(aal1, { factors: [] })).toBe(false);
    expect(routeAccess("/dashboard/account", { signedIn: true, needsStepUp: false })).toEqual({ kind: "continue" });
  });
});
