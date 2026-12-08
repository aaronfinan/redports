import { redirect } from "@sveltejs/kit";
import { markPasswordRecovery, resolveAuthRedirect } from "$lib/server/auth";
import type { RequestHandler } from "./$types";

/** Completes Supabase's PKCE flow for magic links and OAuth. */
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
