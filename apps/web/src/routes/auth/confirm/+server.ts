import { redirect } from "@sveltejs/kit";
import type { EmailOtpType } from "@supabase/supabase-js";
import { markPasswordRecovery, resolveAuthRedirect } from "$lib/server/auth";
import type { RequestHandler } from "./$types";

/**
 * Link types the email templates send. Sign-in by email link ("magiclink")
 * is turned off, so those links are refused even if Supabase sends one.
 */
const ACCEPTED_TYPES: readonly EmailOtpType[] = ["signup", "email", "recovery", "invite", "email_change"];

function acceptedType(value: string | null): EmailOtpType | null {
  return ACCEPTED_TYPES.find((type) => type === value) ?? null;
}

/** Completes email confirmation via token_hash (Supabase SSR / PKCE email template). */
export const GET: RequestHandler = async ({ url, locals, cookies }) => {
  const tokenHash = url.searchParams.get("token_hash");
  const type = acceptedType(url.searchParams.get("type"));
  const defaultNext = type === "recovery" ? "/reset-password" : "/dashboard";
  const next = resolveAuthRedirect(url.searchParams.get("next"), url.origin, defaultNext);

  if (tokenHash && type) {
    const { error } = await locals.supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    if (!error) {
      if (type === "recovery" || type === "invite" || next === "/reset-password") {
        markPasswordRecovery(cookies, url.protocol === "https:");
      }
      redirect(303, next);
    }
  }

  if (type === "recovery") {
    redirect(303, "/forgot-password?error=reset_link_invalid");
  }

  redirect(303, "/login?error=email_confirmation_failed");
};
