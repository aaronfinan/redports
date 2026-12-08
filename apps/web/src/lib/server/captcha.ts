/**
 * Server side of the Turnstile CAPTCHA on auth forms. The browser widget
 * puts its token in a hidden `captchaToken` field; Supabase Auth verifies it
 * (Auth > Attack Protection), so the app only passes it through.
 */

export const CAPTCHA_FIELD = "captchaToken";

export const CAPTCHA_ERROR_MESSAGE =
  "We couldn't complete the security check. Wait a moment, then try again.";

/** The token from a submitted form, or undefined when CAPTCHA is off (no widget rendered). */
export function captchaTokenFrom(form: FormData): string | undefined {
  const value = form.get(CAPTCHA_FIELD);
  if (typeof value !== "string") return undefined;
  const token = value.trim();
  // Turnstile tokens are at most 2048 characters.
  if (!token || token.length > 2048) return undefined;
  return token;
}

/** Supabase Auth rejects a missing, spent or invalid token with `captcha_failed`. */
export function isCaptchaError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === "captcha_failed" || /captcha/i.test(error.message ?? "");
}
