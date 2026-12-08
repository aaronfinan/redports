import type { SupabaseClient } from "@supabase/supabase-js";
import { CAPTCHA_ERROR_MESSAGE, isCaptchaError } from "$lib/server/captcha";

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
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return defaultPath;
  }
}

/** Where to send a user after onboarding. Redports is free: straight to the dashboard. */
export const POST_ONBOARDING_PATH = "/dashboard";

/** Builds the PKCE callback URL Supabase redirects to after OAuth / magic links. */
export function authCallbackUrl(origin: string, next: string): string {
  return `${origin}/auth/callback?next=${encodeURIComponent(next)}`;
}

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
