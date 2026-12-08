import { fail } from "@sveltejs/kit";
import { passwordResetEmailRedirectTo } from "$lib/server/auth";
import { CAPTCHA_ERROR_MESSAGE, captchaTokenFrom, isCaptchaError } from "$lib/server/captcha";
import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ url }) => {
  const email = url.searchParams.get("email");
  const errorCode = url.searchParams.get("error");
  const error =
    errorCode === "reset_link_invalid"
      ? "That reset link is invalid or has expired. Request a new one below."
      : null;

  return { email: email?.trim() || null, error };
};

export const actions: Actions = {
  default: async ({ request, locals, url }) => {
    const form = await request.formData();
    const email = String(form.get("email") ?? "").trim();

    if (!email) {
      return fail(400, { error: "Enter your email address.", email });
    }

    const { error } = await locals.supabase.auth.resetPasswordForEmail(email, {
      redirectTo: passwordResetEmailRedirectTo(url.origin),
      captchaToken: captchaTokenFrom(form),
    });

    // A failed security check says nothing about the account, so report it.
    if (isCaptchaError(error)) {
      return fail(400, { error: CAPTCHA_ERROR_MESSAGE, email });
    }

    // Otherwise always show success — don't reveal whether the email is registered.
    return { resetEmailSent: true, email };
  },
};
