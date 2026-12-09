import { error, redirect } from "@sveltejs/kit";
import { TWO_FACTOR_SETUP_PATH, twoFactorStepUpPath } from "$lib/server/auth";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "$lib/server/supabase-admin";
import { requireEnv, type AppEnv } from "$lib/server/env";

export interface AdminContext {
  userId: string;
  email: string;
}

export async function getAdminProfile(
  supabase: SupabaseClient,
  userId: string,
): Promise<{ isAdmin: boolean; email: string } | null> {
  const { data, error: profileError } = await supabase
    .from("profiles")
    .select("is_admin, email")
    .eq("id", userId)
    .maybeSingle();

  if (profileError || !data) return null;
  return {
    isAdmin: Boolean(data.is_admin),
    email: data.email,
  };
}

export type AdminAssurance = "ok" | "needs_setup" | "needs_code";

/**
 * Admin pages need two-factor sign-in (AAL2). The level is read from the
 * current access token through getUser(jwt), so both the token and the
 * factor list are checked with Supabase Auth, not taken from the cookie.
 */
export async function adminAssurance(supabase: SupabaseClient): Promise<AdminAssurance> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) return "needs_code";

  const { data, error: aalError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel(session.access_token);
  if (aalError || !data) return "needs_code";
  if (data.currentLevel === "aal2") return "ok";
  // nextLevel is aal2 only when the account has a verified factor.
  return data.nextLevel === "aal2" ? "needs_code" : "needs_setup";
}

/**
 * `returnTo` is where the two-factor step sends the admin back to.
 * Throws a 403 for non-admins, or redirects to set up or enter a code.
 */
export async function requireAdmin(
  supabase: SupabaseClient,
  userId: string,
  returnTo = "/dashboard/admin",
): Promise<AdminContext> {
  const profile = await getAdminProfile(supabase, userId);
  if (!profile?.isAdmin) {
    error(403, "Admin access required.");
  }

  const assurance = await adminAssurance(supabase);
  if (assurance === "needs_setup") redirect(303, TWO_FACTOR_SETUP_PATH);
  if (assurance === "needs_code") redirect(303, twoFactorStepUpPath(returnTo));

  return {
    userId,
    email: profile.email,
  };
}

export function createAdminServiceClient(env: Pick<AppEnv, "SUPABASE_URL" | "SUPABASE_SERVICE_ROLE_KEY">) {
  return createAdminClient(env);
}

export function getAdminSupabase() {
  const env = requireEnv(["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);
  return createAdminClient(env);
}
