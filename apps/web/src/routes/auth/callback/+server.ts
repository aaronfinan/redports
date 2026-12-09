import { redirect } from "@sveltejs/kit";
import { markPasswordRecovery, resolveAuthRedirect } from "$lib/server/auth";
import type { RequestHandler } from "./$types";

/**
 * Completes Supabase's PKCE code exchange. Nothing in the app starts a PKCE
 * sign-in now (email-link sign-in was removed and there's no OAuth), and an
 * exchange only works with the code verifier cookie set by the request that
 * started it, so this is kept only for links already sent.
 */
export const GET: RequestHandler = async ({ url, locals, cookies }) => {
  const authError = url.searchParams.get("error");
  if (authError) {
    redirect(303, "/login?error=auth_callback_failed");
  }

  const code = url.searchParams.get("code");
  const next = resolveAuthRedirect(url.searchParams.get("next"), url.origin);

  if (code) {
    const { error } = await locals.supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      if (next === "/reset-password") {
        markPasswordRecovery(cookies, url.protocol === "https:");
      }
      redirect(303, next);
    }
  }

  redirect(303, "/login?error=auth_callback_failed");
};
