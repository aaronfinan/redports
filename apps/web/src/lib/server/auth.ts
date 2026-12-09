import type { SupabaseClient } from "@supabase/supabase-js";
import { CAPTCHA_ERROR_MESSAGE, isCaptchaError } from "$lib/server/captcha";
import { decodePathname } from "$lib/server/security";

/** Accept only same-origin relative paths for post-auth redirects. */
export function sanitizeLocalRedirect(path: string | null | undefined, defaultPath = "/dashboard"): string {
  if (!path) return defaultPath;
  if (!path.startsWith("/") || path.startsWith("//") || path.startsWith("/\\")) {
    return defaultPath;
  }
  if (path.includes("\\") || /[\u0000-\u001F\u007F]/.test(path)) {
    return defaultPath;
  }

  try {
    const parsed = new URL(path, "http://local.invalid");
    if (parsed.origin !== "http://local.invalid") {
      return defaultPath;
    }
    const result = `${parsed.pathname}${parsed.search}${parsed.hash}`;
    // Dot segments are resolved by the parser, so "/..//evil.com" or
    // "/%2e//evil.com" come out as "//evil.com": a protocol-relative URL
    // that browsers would follow to another site.
    if (result.startsWith("//") || result.startsWith("/\\")) {
      return defaultPath;
    }
    return result;
  } catch {
    return defaultPath;
  }
}

/** Where to send a user after onboarding. Redports is free: straight to the dashboard. */
export const POST_ONBOARDING_PATH = "/dashboard";

/** Destination passed to signUp/resend; encoded as the `next` param in the confirm email link. */
export function signupEmailRedirectTo(origin: string, next: string): string {
  return `${origin}${next}`;
}

/** Destination passed to admin invite emails; user sets a password after accepting. */
export function inviteAcceptRedirectTo(origin: string): string {
  return `${origin}/reset-password`;
}

/** Destination passed to resetPasswordForEmail; encoded as the `next` param in the recovery email link. */
export function passwordResetEmailRedirectTo(origin: string): string {
  return `${origin}/reset-password`;
}

export const PASSWORD_RECOVERY_COOKIE = "password_recovery";

/** Resolves where to send the user after a successful auth callback. */
export function postAuthPath(options: { redirectTo?: string | null; defaultPath?: string }): string {
  const { redirectTo, defaultPath = "/dashboard" } = options;
  if (redirectTo) {
    return sanitizeLocalRedirect(redirectTo, defaultPath);
  }
  return defaultPath;
}

/** Normalizes a post-auth redirect target from query params (path or same-origin URL). */
export function resolveAuthRedirect(next: string | null, origin: string, defaultPath = "/dashboard"): string {
  if (!next) return defaultPath;
  if (next.startsWith("/")) {
    return sanitizeLocalRedirect(next, defaultPath);
  }

  try {
    const target = new URL(next);
    if (target.origin === origin) {
      return sanitizeLocalRedirect(`${target.pathname}${target.search}${target.hash}`, defaultPath);
    }
  } catch {
    /* ignore malformed URLs */
  }

  return defaultPath;
}

export function isEmailNotConfirmedError(error: { code?: string; message?: string }): boolean {
  return error.code === "email_not_confirmed" || /email not confirmed/i.test(error.message ?? "");
}

export async function resendSignupConfirmation(
  supabase: SupabaseClient,
  email: string,
  origin: string,
  next: string,
  captchaToken?: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await supabase.auth.resend({
    type: "signup",
    email,
    options: { emailRedirectTo: signupEmailRedirectTo(origin, next), captchaToken },
  });

  if (error) return { ok: false, error: isCaptchaError(error) ? CAPTCHA_ERROR_MESSAGE : error.message };
  return { ok: true };
}

export function markPasswordRecovery(cookies: import("@sveltejs/kit").Cookies, secure = true): void {
  cookies.set(PASSWORD_RECOVERY_COOKIE, "1", {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure,
    maxAge: 60 * 15,
  });
}

export function clearPasswordRecovery(cookies: import("@sveltejs/kit").Cookies): void {
  cookies.delete(PASSWORD_RECOVERY_COOKIE, { path: "/" });
}

export function hasPasswordRecovery(cookies: import("@sveltejs/kit").Cookies): boolean {
  return cookies.get(PASSWORD_RECOVERY_COOKIE) === "1";
}

export type SignOutScope = "local" | "global";

/** `?scope=global` means "sign out on all devices"; anything else signs out this device only. */
export function parseSignOutScope(value: string | null | undefined): SignOutScope {
  return value === "global" ? "global" : "local";
}

/**
 * POST /auth/logout. The default signs out this device only (local scope):
 * a global sign-out revokes every session, and prune_push_subscriptions
 * would then delete every other device's push subscription with it.
 *
 * "Sign out on all devices" (scope "global") revokes every session and
 * deletes all of the user's push subscriptions straight away, so no device
 * keeps receiving pushes until the next prune. A failed delete never blocks
 * the sign-out itself; the prune sweep removes those rows later.
 */
export async function signOutUser(options: {
  supabase: Pick<SupabaseClient, "auth">;
  scope: SignOutScope;
  userId: string | null;
  getAdmin: () => Pick<SupabaseClient, "from">;
}): Promise<void> {
  const { supabase, scope, userId } = options;
  if (scope === "global" && userId) {
    try {
      const { error } = await options.getAdmin().from("push_subscriptions").delete().eq("user_id", userId);
      if (error) console.error("sign_out_push_delete_failed", { message: error.message });
    } catch (error) {
      console.error("sign_out_push_delete_failed", {
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }
  await supabase.auth.signOut({ scope });
}

/** Step-up page: a signed-in user with a verified second factor (authenticator app or passkey) uses it here. */
export const TWO_FACTOR_PATH = "/two-factor";

/** Where Account → Two-factor sign-in lives (enrol an authenticator app or passkey). */
export const TWO_FACTOR_SETUP_PATH = "/dashboard/account?twoFactor=required#two-factor";

/** After a backup code turned two-factor sign-in off: the account page says so. */
export const BACKUP_CODE_RESET_PATH = "/dashboard/account?twoFactor=reset#two-factor";

export function twoFactorStepUpPath(redirectTo: string): string {
  return `${TWO_FACTOR_PATH}?redirectTo=${encodeURIComponent(sanitizeLocalRedirect(redirectTo))}`;
}

/**
 * The `aal` claim of a Supabase access token. Only call this with a token
 * that has already been checked with Supabase Auth (getUser), as
 * safeGetSession does: the signature is not checked here.
 */
export function accessTokenAal(accessToken: string | null | undefined): "aal1" | "aal2" | null {
  if (!accessToken) return null;
  const payload = accessToken.split(".")[1];
  if (!payload) return null;
  try {
    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const claims = JSON.parse(atob(padded)) as { aal?: unknown };
    return claims.aal === "aal1" || claims.aal === "aal2" ? claims.aal : null;
  } catch {
    return null;
  }
}

type FactorLike = { status?: string; factor_type?: string };

/** The account's first verified factor of a type, from getUser()'s factor list (never from a form). */
export function verifiedFactorOfType<F extends FactorLike & { id: string }>(
  user: { factors?: F[] | null } | null | undefined,
  type: "totp" | "webauthn",
): F | null {
  return (user?.factors ?? []).find((factor) => factor.factor_type === type && factor.status === "verified") ?? null;
}

/** True when the user has finished setting up at least one second factor. */
export function hasVerifiedFactor(user: { factors?: FactorLike[] | null } | null | undefined): boolean {
  return (user?.factors ?? []).some((factor) => factor.status === "verified");
}

/**
 * A signed-in user with a verified factor whose session hasn't passed the
 * second step yet (a password-only sign-in). `user` must come from
 * getUser(), so its factor list is current.
 */
export function needsTwoFactorStepUp(
  session: { access_token: string } | null | undefined,
  user: { factors?: FactorLike[] | null } | null | undefined,
): boolean {
  if (!session || !user) return false;
  return hasVerifiedFactor(user) && accessTokenAal(session.access_token) !== "aal2";
}

/** Six digits, spaces ignored (authenticator apps often show "123 456"). */
export function parseTotpCode(value: FormDataEntryValue | null): string | null {
  const code = String(value ?? "").replace(/\s+/g, "");
  return /^\d{6}$/.test(code) ? code : null;
}

/** Need a session (prefix match on the decoded path). */
export const PROTECTED_PREFIXES = ["/dashboard", "/onboarding", "/admin", "/tip/", TWO_FACTOR_PATH] as const;
/** Signed-in users are sent on to the dashboard. */
export const AUTH_PAGES = ["/login", "/signup", "/forgot-password"] as const;

export type RouteAccess =
  | { kind: "continue" }
  | { kind: "redirect"; location: string }
  /** JSON endpoint called before the two-factor code was entered. */
  | { kind: "refuse" };

/**
 * The hooks auth guard's decision for a request. `rawPath` is
 * `event.url.pathname`, still percent-encoded: it's decoded here the way
 * SvelteKit decodes it for routing, so `/%64ashboard` is guarded like
 * `/dashboard`. A malformed encoding is treated as protected.
 */
export function routeAccess(rawPath: string, state: { signedIn: boolean; needsStepUp: boolean }): RouteAccess {
  const path = decodePathname(rawPath);
  const isProtected = path === null || PROTECTED_PREFIXES.some((prefix) => path.startsWith(prefix));
  const isAuthPage = path !== null && AUTH_PAGES.some((prefix) => path.startsWith(prefix));
  const returnPath = path ?? "/dashboard";

  if (isProtected && !state.signedIn) {
    return { kind: "redirect", location: `/login?redirectTo=${encodeURIComponent(returnPath)}` };
  }

  // An account with a second factor needs it before anything signed-in:
  // pages go to the two-factor step, JSON endpoints are refused.
  if (state.signedIn && state.needsStepUp) {
    const isStepUpPage = path !== null && path.startsWith(TWO_FACTOR_PATH);
    if (isProtected && !isStepUpPage) {
      return { kind: "redirect", location: twoFactorStepUpPath(returnPath) };
    }
    if (path !== null && path.startsWith("/api/")) {
      return { kind: "refuse" };
    }
  }

  if (isAuthPage && state.signedIn) {
    return { kind: "redirect", location: "/dashboard" };
  }

  return { kind: "continue" };
}
