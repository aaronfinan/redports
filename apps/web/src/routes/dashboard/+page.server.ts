import { fail } from "@sveltejs/kit";
import { loadDueTipPrompt } from "$lib/server/tip-prompts";
import { tipPromptTriggerFor } from "$lib/tip-prompt";
import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ locals, url, parent }) => {
  const { data: reports } = await locals.supabase
    .from("reports")
    .select(
      "id, name, num_events, num_venues, is_active, daily_updates, daily_update_time, daily_update_timezone, last_checked_at, last_check_error, credentials_invalid_at, currency_code, currency_symbol, push_enabled, telegram_enabled",
    )
    .eq("user_id", locals.user!.id)
    .order("created_at", { ascending: true });

  // Automatic tip prompts: decided here, marked shown by
  // /api/tips/prompt when the page actually displays one.
  const { hasTipped, tipsEnabled } = await parent();
  const tipPrompt = tipsEnabled
    ? await loadDueTipPrompt(locals.supabase, locals.user!.id, hasTipped, tipPromptTriggerFor(url))
    : null;

  // Banner: a report sends daily updates as notifications but no
  // device is set up for them.
  const pushReportCount = (reports ?? []).filter(
    (report) => report.push_enabled && report.daily_updates && report.is_active !== false,
  ).length;
  // Null when not counted: only a real 0 means "no device".
  let pushDeviceCount: number | null = null;
  if (pushReportCount > 0) {
    const { count } = await locals.supabase.from("push_subscriptions").select("id", { count: "exact", head: true });
    pushDeviceCount = count ?? 0;
  }

  return { reports: reports ?? [], tipPrompt, pushReportCount, pushDeviceCount };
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
