import { error, fail, redirect } from "@sveltejs/kit";
import { parseDeliveryForm, saveDeliverySettings, saveShareDeliverySettings } from "$lib/server/delivery";
import { requireEnv, workerEnvOrUndefined } from "$lib/server/env";
import { reenterRed61Password } from "$lib/server/reports";
import {
  leaveSharedReport,
  listReportRecipients,
  loadSharedReport,
  normalizeShareEmail,
  removeRecipient,
  shareReport,
} from "$lib/server/sharing";
import { createAdminClient } from "$lib/server/supabase-admin";
import { loadDueTipPrompt } from "$lib/server/tip-prompts";
import { isSetupUrl } from "$lib/report-setup";
import { tipPromptTriggerFor } from "$lib/tip-prompt";
import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ params, locals, url, parent }) => {
  const userId = locals.user!.id;
  const [{ data: report }, { count: pushDeviceCount }] = await Promise.all([
    locals.supabase
      .from("reports")
      .select(
        "id, name, red61_username, is_active, daily_updates, daily_update_time, daily_update_timezone, daily_update_mode, push_enabled, telegram_enabled, num_events, num_venues, currency_code, currency_symbol, last_checked_at, last_check_error, credentials_invalid_at, created_at",
      )
      .eq("id", params.id)
      .eq("user_id", userId)
      .maybeSingle(),
    // RLS: own devices only.
    locals.supabase.from("push_subscriptions").select("id", { count: "exact", head: true }),
  ]);

  if (!report) {
    // Shared with this user? Only the columns a recipient may see.
    const env = requireEnv(["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);
    const shared = await loadSharedReport(createAdminClient(env), userId, params.id);
    if (!shared) error(404, "Report not found");
    return {
      report: {
        id: shared.id,
        name: shared.name,
        is_active: shared.is_active,
        num_events: shared.num_events,
        num_venues: shared.num_venues,
        currency_code: shared.currency_code,
        currency_symbol: shared.currency_symbol,
        credentials_invalid_at: shared.credentials_invalid_at,
        daily_update_timezone: shared.daily_update_timezone,
        // The recipient's own daily update.
        push_enabled: shared.push_enabled,
        telegram_enabled: shared.telegram_enabled,
        daily_updates: shared.daily_updates,
        daily_update_time: shared.daily_update_time,
        daily_update_mode: shared.daily_update_mode,
      },
      sharedBy: shared.owner_email,
      recipients: [],
      pushDeviceCount: pushDeviceCount ?? 0,
      setup: false,
      tipPrompt: null,
    };
  }

  const env = requireEnv(["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);
  const recipients = await listReportRecipients(createAdminClient(env), userId, report.id);

  // Setup finished (afterReportSetup): prompts 1 and 2 may show here.
  const { hasTipped, tipsEnabled } = await parent();
  const trigger = tipPromptTriggerFor(url);
  const tipPrompt =
    tipsEnabled && trigger === "report_added"
      ? await loadDueTipPrompt(locals.supabase, userId, hasTipped, trigger)
      : null;

  // Metadata only. Figures come from the device and the live endpoint.
  return {
    report,
    sharedBy: null,
    recipients,
    pushDeviceCount: pushDeviceCount ?? 0,
    setup: isSetupUrl(url) && report.is_active !== false,
    tipPrompt,
  };
};

export const actions: Actions = {
  rename: async ({ request, params, locals }) => {
    const form = await request.formData();
    const name = String(form.get("name") ?? "").trim();
    if (!name || name.length > 20) {
      return fail(400, { error: "Name must be 1-20 characters." });
    }
    const { error: dbError } = await locals.supabase
      .from("reports")
      .update({ name })
      .eq("id", params.id)
      .eq("user_id", locals.user!.id);
    if (dbError) {
      console.error(`Report ${params.id}: rename failed (${dbError.code ?? "unknown"}).`);
      return fail(400, { error: "Couldn't rename the report. Try again." });
    }
    return { success: true };
  },

  /** The Delivery card: channels, schedule and send mode. Also step 2 of setup. */
  saveDelivery: async ({ request, params, locals }) => {
    const parsed = parseDeliveryForm(await request.formData());
    if (!parsed.ok) return fail(400, { deliveryError: parsed.error });

    const env = requireEnv(["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);
    const context = {
      userClient: locals.supabase,
      admin: createAdminClient(env),
      queue: workerEnvOrUndefined()?.PUSH_QUEUE,
      userId: locals.user!.id,
      reportId: params.id,
    };
    let result = await saveDeliverySettings(context, parsed.settings);
    // Not theirs: a report shared with them has its own settings.
    if (!result.ok && result.status === 404) result = await saveShareDeliverySettings(context, parsed.settings);
    if (!result.ok) return fail(result.status, { deliveryError: result.error });
    return { deliverySaved: true, delivery: result };
  },

  reenterPassword: async ({ request, params, locals }) => {
    const form = await request.formData();
    const password = String(form.get("password") ?? "");
    if (!password) return fail(400, { passwordError: "Enter the shareable link password." });
    if (password.length > 512) return fail(400, { passwordError: "That password is too long." });

    const env = requireEnv(["CRED_ENCRYPTION_KEY", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);
    const result = await reenterRed61Password(locals.supabase, env.CRED_ENCRYPTION_KEY, {
      reportId: params.id,
      userId: locals.user!.id,
      password,
      admin: createAdminClient(env),
    });
    if (!result.ok) return fail(result.status, { passwordError: result.error });
    return { passwordSaved: true, live: result.snapshot };
  },

  pause: async ({ params, locals }) => {
    const { data: report } = await locals.supabase
      .from("reports")
      .select("id, is_active")
      .eq("id", params.id)
      .eq("user_id", locals.user!.id)
      .maybeSingle();

    if (!report) return fail(404, { error: "Report not found." });
    if (report.is_active === false) return { success: true };

    await locals.supabase
      .from("reports")
      .update({ is_active: false, daily_updates: false })
      .eq("id", params.id)
      .eq("user_id", locals.user!.id);
    return { success: true, paused: true };
  },

  activate: async ({ params, locals }) => {
    // Resuming is the user's choice: paused reports already count toward
    // the fair-use cap, so there's nothing to check.
    const { data: resumed } = await locals.supabase
      .from("reports")
      .update({ is_active: true })
      .eq("id", params.id)
      .eq("user_id", locals.user!.id)
      .select("id")
      .maybeSingle();
    if (!resumed) return fail(404, { error: "Report not found." });
    return { success: true, activated: true };
  },

  /** Share with someone by email address (view only). */
  share: async ({ request, params, locals }) => {
    const parsed = normalizeShareEmail((await request.formData()).get("email"));
    if (!parsed.ok) return fail(400, { shareError: parsed.error });

    const { data: report } = await locals.supabase
      .from("reports")
      .select("id, name")
      .eq("id", params.id)
      .eq("user_id", locals.user!.id)
      .maybeSingle();
    if (!report) return fail(404, { shareError: "Report not found." });

    const env = requireEnv(["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);
    const worker = workerEnvOrUndefined();
    const result = await shareReport({
      admin: createAdminClient(env),
      sender: worker?.EMAIL,
      ownerId: locals.user!.id,
      ownerEmail: locals.user!.email ?? "",
      reportId: report.id,
      reportName: report.name,
      recipientEmail: parsed.email,
      siteUrl: worker?.PUBLIC_SITE_URL || "https://redports.app",
    });
    if (!result.ok) return fail(result.status, { shareError: result.error, shareEmail: parsed.email });
    return { shareMessage: result.message };
  },

  /** The owner removes someone, or cancels an invitation. */
  unshare: async ({ request, params, locals }) => {
    const form = await request.formData();
    const userId = String(form.get("userId") ?? "");
    const email = String(form.get("email") ?? "");
    if (!userId && !email) return fail(400, { shareError: "Choose who to remove." });
    const removed = await removeRecipient(locals.supabase, params.id, userId ? { userId } : { email });
    if (!removed) return fail(400, { shareError: "Couldn't remove them. Try again." });
    return { unshared: true };
  },

  /** A recipient leaves a report shared with them. */
  leave: async ({ params, locals }) => {
    const left = await leaveSharedReport(locals.supabase, locals.user!.id, params.id);
    if (!left) return fail(400, { error: "Couldn't remove the report. Try again." });
    redirect(303, "/dashboard");
  },

  delete: async ({ params, locals }) => {
    const { error: dbError } = await locals.supabase
      .from("reports")
      .delete()
      .eq("id", params.id)
      .eq("user_id", locals.user!.id);
    if (dbError) {
      console.error(`Report ${params.id}: delete failed (${dbError.code ?? "unknown"}).`);
      return fail(400, { error: "Couldn't delete the report. Try again." });
    }
    redirect(303, "/dashboard");
  },
};
