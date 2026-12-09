/**
 * Password rule for sign-up and password changes. Matches Supabase Auth's
 * "lowercase, uppercase letters and digits" requirement with a 12 character
 * minimum, so the form explains a refusal before Supabase gives one.
 * Shared by the server actions and the forms' hint text.
 */
export const PASSWORD_MIN_LENGTH = 12;

export const PASSWORD_RULE_HINT = `At least ${PASSWORD_MIN_LENGTH} characters, with a lowercase letter, a capital letter and a number.`;

export const PASSWORD_RULE_ERROR = `Password needs at least ${PASSWORD_MIN_LENGTH} characters, with a lowercase letter, a capital letter and a number.`;

/** Supabase checks these exact ASCII sets. */
export function meetsPasswordRule(password: string): boolean {
  return (
    password.length >= PASSWORD_MIN_LENGTH && /[a-z]/.test(password) && /[A-Z]/.test(password) && /[0-9]/.test(password)
  );
}

/** The error to show for a password, or null when it's acceptable. */
export function passwordRuleError(password: string): string | null {
  return meetsPasswordRule(password) ? null : PASSWORD_RULE_ERROR;
}

/**
 * Words for Supabase's own `weak_password` refusal, or null for any other
 * error. Its `reasons` say whether the rule failed or the password is known
 * from a breach (when leaked password protection is on).
 */
export function weakPasswordMessage(
  error: { code?: string; reasons?: readonly string[] } | null | undefined,
): string | null {
  if (error?.code !== "weak_password") return null;
  if (error.reasons?.includes("pwned")) {
    return "That password has appeared in a data breach. Choose a different one.";
  }
  return PASSWORD_RULE_ERROR;
}
