import { fail, redirect } from "@sveltejs/kit";
import { clearPasswordRecovery, hasPasswordRecovery } from "$lib/server/auth";
import { requireEnv } from "$lib/server/env";
import { deleteUserPushSubscriptions } from "$lib/server/push";
import { createAdminClient } from "$lib/server/supabase-admin";
import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ locals, cookies }) => {
  const {
    data: { session },
  } = await locals.supabase.auth.getSession();

  if (!session) {
    redirect(303, "/forgot-password");
  }

  if (!hasPasswordRecovery(cookies)) {
    redirect(303, "/forgot-password?error=reset_link_required");
  }

  return {};
};

export const actions: Actions = {
  default: async ({ request, locals, cookies, platform }) => {
    if (!hasPasswordRecovery(cookies)) {
      return fail(403, { error: "Open the password reset link from your email before setting a new password." });
    }

    const form = await request.formData();
    const password = String(form.get("password") ?? "");
    const confirmPassword = String(form.get("confirmPassword") ?? "");

    if (!password || !confirmPassword) {
      return fail(400, { error: "Enter and confirm your new password." });
    }

    if (password.length < 8) {
      return fail(400, { error: "Password must be at least 8 characters." });
    }

    if (password !== confirmPassword) {
      return fail(400, { error: "Passwords do not match." });
    }

    const { data: updated, error } = await locals.supabase.auth.updateUser({ password });
    if (error) {
      return fail(400, { error: error.message });
    }

    // A new password stops every device's notifications; the
    // devices still in use re-subscribe on their next visit. The database
    // trigger on auth.users does the same; this covers setups without it.
    if (updated.user) {
      try {
        const env = requireEnv(platform, ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);
        await deleteUserPushSubscriptions(createAdminClient(env), updated.user.id);
      } catch {
        console.error("Push cleanup after password reset failed.");
      }
    }

    clearPasswordRecovery(cookies);
    redirect(303, "/dashboard");
  },
};
