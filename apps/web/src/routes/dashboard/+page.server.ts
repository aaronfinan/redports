import { fail } from "@sveltejs/kit";
import { requireEnv } from "$lib/server/env";
import { claimPendingShares, listSharedReports } from "$lib/server/sharing";
import { createAdminClient } from "$lib/server/supabase-admin";
import { loadDueTipPrompt } from "$lib/server/tip-prompts";
import { tipPromptTriggerFor } from "$lib/tip-prompt";
import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ locals, url, parent }) => {
  const admin = createAdminClient(requireEnv(["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]));
  const [{ data: reports }, shared] = await Promise.all([
    locals.supabase
      .from("reports")
      .select(
        "id, name, num_events, num_venues, is_active, daily_updates, daily_update_time, daily_update_timezone, last_checked_at, last_check_error, credentials_invalid_at, currency_code, currency_symbol, push_enabled, telegram_enabled",
      )
      .eq("user_id", locals.user!.id)
      .order("created_at", { ascending: true }),
    // Invitations to this (confirmed) address become shares first.
    claimPendingShares(admin, locals.user!.id).then(() => listSharedReports(admin, locals.user!.id)),
  ]);

  // Same shape as the user's own rows, so the list renders both, with the
  // recipient's own daily update settings.
  const sharedReports = shared.map((report) => ({
    id: report.id,
    name: report.name,
    num_events: report.num_events,
    num_venues: report.num_venues,
    is_active: report.is_active,
    daily_updates: report.daily_updates,
    daily_update_time: report.daily_update_time,
    daily_update_timezone: report.daily_update_timezone,
    last_checked_at: null,
    last_check_error: null,
    credentials_invalid_at: report.credentials_invalid_at,
    currency_code: report.currency_code,
    currency_symbol: report.currency_symbol,
    push_enabled: report.push_enabled,
    telegram_enabled: report.telegram_enabled,
    shared_by: report.owner_email as string | null,
  }));

  // Automatic tip prompts: decided here, marked shown by
  // /api/tips/prompt when the page actually displays one.
  const { hasTipped, tipsEnabled } = await parent();
  const tipPrompt = tipsEnabled
    ? await loadDueTipPrompt(locals.supabase, locals.user!.id, hasTipped, tipPromptTriggerFor(url))
    : null;

  // Banner: a report sends daily updates as notifications but no
  // device is set up for them.
  const pushReportCount = [...(reports ?? []), ...sharedReports].filter(
    (report) => report.push_enabled && report.daily_updates && report.is_active !== false,
  ).length;
  // Null when not counted: only a real 0 means "no device".
  let pushDeviceCount: number | null = null;
  if (pushReportCount > 0) {
    const { count } = await locals.supabase.from("push_subscriptions").select("id", { count: "exact", head: true });
    pushDeviceCount = count ?? 0;
  }

  return {
    reports: (reports ?? []).map((report) => ({ ...report, shared_by: null as string | null })),
    sharedReports,
    tipPrompt, pushReportCount, pushDeviceCount };
};

export const actions: Actions = {
  delete: async ({ request, locals }) => {
    const form = await request.formData();
    const id = String(form.get("id") ?? "");

    const { error } = await locals.supabase.from("reports").delete().eq("id", id).eq("user_id", locals.user!.id);
    if (error) {
      console.error(`Report ${id}: delete failed (${error.code ?? "unknown"}).`);
      return fail(400, { error: "Couldn't delete the report. Try again." });
    }
    return { success: true };
  },
};
