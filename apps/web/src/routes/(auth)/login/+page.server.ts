import { fail, redirect } from "@sveltejs/kit";
import { CAPTCHA_ERROR_MESSAGE, captchaTokenFrom, isCaptchaError } from "$lib/server/captcha";
import {
  isEmailNotConfirmedError,
  needsTwoFactorStepUp,
  postAuthPath,
  resendSignupConfirmation,
  sanitizeLocalRedirect,
  twoFactorStepUpPath,
} from "$lib/server/auth";
import type { Actions, PageServerLoad } from "./$types";

/**
 * The form posts to `?/password`, which replaces the page's query string,
 * so the destination travels in a hidden field. The query param is still
 * read for no-JS posts to the page URL. Either way it's sanitised.
 */
function redirectTarget(form: FormData, url: URL): string {
  const fromForm = form.get("redirectTo");
  return sanitizeLocalRedirect(typeof fromForm === "string" && fromForm ? fromForm : url.searchParams.get("redirectTo"));
}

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
    const redirectTo = redirectTarget(form, url);

    if (!email || !password) {
      return fail(400, { error: "Enter your email and password.", email });
    }

    const { data, error } = await locals.supabase.auth.signInWithPassword({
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
          error: "Confirm the email address before logging in. The confirmation link was sent at sign-up.",
          email,
          emailConfirmationRequired: true,
        });
      }

      return fail(400, { error: "Incorrect email or password.", email });
    }

    // An authenticator app is set up: the code comes next. (The hooks guard
    // sends them there anyway; this saves a hop.)
    if (needsTwoFactorStepUp(data.session, data.user)) {
      redirect(303, twoFactorStepUpPath(redirectTo));
    }

    redirect(303, redirectTo);
  },

  resendConfirmation: async ({ request, locals, url }) => {
    const form = await request.formData();
    const email = String(form.get("email") ?? "").trim();
    const redirectTo = redirectTarget(form, url);
    const next = postAuthPath({ redirectTo });

    if (!email) {
      return fail(400, { error: "Enter an email address.", email, emailConfirmationRequired: true });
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
};
