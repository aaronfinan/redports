import { error } from "@sveltejs/kit";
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

export async function requireAdmin(
  supabase: SupabaseClient,
  userId: string,
): Promise<AdminContext> {
  const profile = await getAdminProfile(supabase, userId);
  if (!profile?.isAdmin) {
    error(403, "Admin access required.");
  }

  return {
    userId,
    email: profile.email,
  };
}

export function createAdminServiceClient(env: Pick<AppEnv, "SUPABASE_URL" | "SUPABASE_SERVICE_ROLE_KEY">) {
  return createAdminClient(env);
}

export function getAdminSupabase(platform: App.Platform | undefined) {
  const env = requireEnv(platform, ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);
  return createAdminClient(env);
}
