import { fail, redirect } from "@sveltejs/kit";
import { DEFAULT_DAILY_UPDATE_TIME, DEFAULT_DAILY_UPDATE_TIMEZONE, isValidIanaTimeZone } from "@redports/core";
import { requireEnv } from "$lib/server/env";
import { createReport } from "$lib/server/reports";
import { createAdminClient } from "$lib/server/supabase-admin";
import { setupPath } from "$lib/report-setup";
import type { Actions } from "./$types";

export const actions: Actions = {
  /**
   * Step 1 of 2: Red61 details only. The password is used once
   * here and never travels to step 2. The report starts with no channel and
   * no daily update; step 2 (the Delivery card) is the end of setup, which
   * is when the tip prompt may show.
   */
  default: async ({ request, locals }) => {
    const form = await request.formData();
    const name = String(form.get("name") ?? "").trim();
    const shareableLink = String(form.get("shareableLink") ?? "").trim();
    const username = String(form.get("username") ?? "").trim();
    const password = String(form.get("password") ?? "");
    const rawTimeZone = String(form.get("timezone") ?? "").trim();
    const timeZone = isValidIanaTimeZone(rawTimeZone) ? rawTimeZone : DEFAULT_DAILY_UPDATE_TIMEZONE;

    const values = { name, shareableLink, username };

    if (!name || name.length > 20) {
      return fail(400, { error: "Give the report a name up to 20 characters.", field: "name", limitExceeded: false, values });
    }
    if (!shareableLink || !username || !password) {
      return fail(400, {
        error: "Fill in the shareable link, username and password.",
        field: !shareableLink ? "shareableLink" : !username ? "username" : "password",
        limitExceeded: false,
        values,
      });
    }

    const env = requireEnv(["CRED_ENCRYPTION_KEY", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);

    const result = await createReport(
      locals.supabase,
      locals.user!.id,
      env.CRED_ENCRYPTION_KEY,
      { name, shareableLink, username, password, dailyUpdateTime: DEFAULT_DAILY_UPDATE_TIME, dailyUpdateTimeZone: timeZone },
      { writeClient: createAdminClient(env) },
    );

    if (!result.ok) {
      return fail(result.rateLimited ? 429 : 400, { error: result.error, field: null, limitExceeded: result.limitExceeded ?? false, values });
    }

    redirect(303, setupPath(result.id));
  },
};
