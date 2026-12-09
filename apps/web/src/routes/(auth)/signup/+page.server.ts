import { fail, redirect } from "@sveltejs/kit";
import { CAPTCHA_ERROR_MESSAGE, captchaTokenFrom, isCaptchaError } from "$lib/server/captcha";
import { postAuthPath, resendSignupConfirmation, signupEmailRedirectTo } from "$lib/server/auth";
import { passwordRuleError, weakPasswordMessage } from "$lib/password";
import type { Actions } from "./$types";

export const actions: Actions = {
  password: async ({ request, locals, url }) => {
    const form = await request.formData();
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");

    if (!email || !password) {
      return fail(400, { error: "Enter an email and password.", email });
    }
    const passwordError = passwordRuleError(password);
    if (passwordError) {
      return fail(400, { error: passwordError, email });
    }

    const next = postAuthPath({ defaultPath: "/onboarding" });
    const { data, error } = await locals.supabase.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: signupEmailRedirectTo(url.origin, next),
        captchaToken: captchaTokenFrom(form),
      },
    });

    if (error) {
      const message = isCaptchaError(error) ? CAPTCHA_ERROR_MESSAGE : (weakPasswordMessage(error) ?? error.message);
      return fail(400, { error: message, email });
    }

    if (data.session) {
      redirect(303, next);
    }

    return { passwordConfirmationSent: true, email };
  },

  resendConfirmation: async ({ request, locals, url }) => {
    const form = await request.formData();
    const email = String(form.get("email") ?? "").trim();
    const next = postAuthPath({ defaultPath: "/onboarding" });

    if (!email) {
      return fail(400, { error: "Enter an email address.", email });
    }

    const result = await resendSignupConfirmation(
      locals.supabase,
      email,
      url.origin,
      next,
      captchaTokenFrom(form),
    );
    if (!result.ok) {
      return fail(400, { error: result.error, email });
    }

    return { passwordConfirmationSent: true, email, confirmationResent: true };
  },
};
