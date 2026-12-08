import { redirect } from "@sveltejs/kit";
import { parseSignOutScope, signOutUser } from "$lib/server/auth";
import { requireEnv } from "$lib/server/env";
import { createAdminClient } from "$lib/server/supabase-admin";
import type { RequestHandler } from "./$types";

/**
 * Signs out this device only. `POST /auth/logout?scope=global` is
 * "Sign out on all devices": every session is revoked and all of the
 * user's push subscriptions are deleted. See signOutUser.
 */
export const POST: RequestHandler = async ({ locals, url, platform }) => {
  await signOutUser({
    supabase: locals.supabase,
    scope: parseSignOutScope(url.searchParams.get("scope")),
    userId: locals.user?.id ?? null,
    getAdmin: () => createAdminClient(requireEnv(platform, ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"])),
  });
  redirect(303, "/");
};
