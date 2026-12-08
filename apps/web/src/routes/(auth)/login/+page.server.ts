import { fail, redirect } from "@sveltejs/kit";
import { CAPTCHA_ERROR_MESSAGE, captchaTokenFrom, isCaptchaError } from "$lib/server/captcha";
import { authCallbackUrl, isEmailNotConfirmedError, postAuthPath, resendSignupConfirmation, sanitizeLocalRedirect } from "$lib/server/auth";
import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ url }) => {
  const errorCode = url.searchParams.get("error");
  const error =
    errorCode === "auth_callback_failed"
      ? "Sign-in could not be completed. Please try again."
      : errorCode === "email_confirmation_failed"
        ? "That confirmation link is invalid or has expired. Request a new one below."
        : null;

  return {
    redirectTo: sanitizeLocalRedirect(url.searchParams.get("redirectTo")),
    error,
  };
};

export const actions: Actions = {
  password: async ({ request, locals, url }) => {
    const form = await request.formData();
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");
    const redirectTo = sanitizeLocalRedirect(url.searchParams.get("redirectTo"));

    if (!email || !password) {
      return fail(400, { error: "Enter your email and password.", email });
    }

    const { error } = await locals.supabase.auth.signInWithPassword({
      email,
      password,
      options: { captchaToken: captchaTokenFrom(form) },
    });
    if (error) {
      if (isCaptchaError(error)) {
        return fail(400, { error: CAPTCHA_ERROR_MESSAGE, email });
      }
      if (isEmailNotConfirmedError(error)) {
        return fail(400, {
          error: "Confirm your email before logging in. Check your inbox for the link we sent when you signed up.",
          email,
          emailConfirmationRequired: true,
        });
      }

      return fail(400, { error: "Incorrect email or password.", email });
    }

    redirect(303, redirectTo);
  },

  resendConfirmation: async ({ request, locals, url }) => {
    const form = await request.formData();
    const email = String(form.get("email") ?? "").trim();
    const redirectTo = sanitizeLocalRedirect(url.searchParams.get("redirectTo"));
    const next = postAuthPath({ redirectTo });

    if (!email) {
      return fail(400, { error: "Enter your email address.", email, emailConfirmationRequired: true });
    }

    const result = await resendSignupConfirmation(
      locals.supabase,
      email,
      url.origin,
      next,
      captchaTokenFrom(form),
    );
    if (!result.ok) {
      return fail(400, { error: result.error, email, emailConfirmationRequired: true });
    }

    return { confirmationResent: true, email };
  },

  magicLink: async ({ request, locals, url }) => {
    const form = await request.formData();
    const email = String(form.get("email") ?? "").trim();
    const next = postAuthPath({ redirectTo: url.searchParams.get("redirectTo") });

    if (!email) {
      return fail(400, { error: "Enter your email address.", email });
    }

    const { error } = await locals.supabase.auth.signInWithOtp({
      email,
      options: {
        shouldCreateUser: false,
        emailRedirectTo: authCallbackUrl(url.origin, next),
        captchaToken: captchaTokenFrom(form),
      },
    });

    if (error) {
      return fail(400, { error: isCaptchaError(error) ? CAPTCHA_ERROR_MESSAGE : error.message, email });
    }

    return { magicLinkSent: true, email };
  },
};
