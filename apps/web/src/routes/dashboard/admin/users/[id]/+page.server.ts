import { error, fail } from "@sveltejs/kit";
import { getAdminSupabase, requireAdmin } from "$lib/server/admin/auth";
import { parseReportLimitForm, removeReportLimit, setReportLimit } from "$lib/server/admin/overrides";
import { loadUserTips } from "$lib/server/admin/tips";
import { getAdminUserDetail } from "$lib/server/admin/users";
import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ locals, params, platform }) => {
  await requireAdmin(locals.supabase, locals.user!.id);
  const supabase = getAdminSupabase(platform);
  const user = await getAdminUserDetail(supabase, params.id);
  if (!user) {
    error(404, "User not found.");
  }

  const [{ data: override }, tips] = await Promise.all([
    supabase
      .from("account_overrides")
      .select("max_reports, reason, updated_at")
      .eq("user_id", params.id)
      .maybeSingle(),
    loadUserTips(supabase, params.id),
  ]);

  return {
    user,
    override: override as { max_reports: number; reason: string | null; updated_at: string } | null,
    tips,
  };
};

export const actions: Actions = {
  setReportLimit: async ({ request, locals, platform, params }) => {
    const admin = await requireAdmin(locals.supabase, locals.user!.id);
    const supabase = getAdminSupabase(platform);
    const form = await request.formData();
    form.set("userId", params.id);
    const parsed = parseReportLimitForm(form);
    if ("error" in parsed) {
      return fail(400, { error: parsed.error });
    }

    const result = await setReportLimit(supabase, { ...parsed, appliedBy: admin.userId });
    if (!result.ok) {
      return fail(400, { error: result.error });
    }
    return { success: `Report limit set to ${parsed.maxReports}.` };
  },

  removeReportLimit: async ({ locals, platform, params }) => {
    await requireAdmin(locals.supabase, locals.user!.id);
    const supabase = getAdminSupabase(platform);
    const result = await removeReportLimit(supabase, params.id);
    if (!result.ok) {
      return fail(400, { error: result.error });
    }
    return { success: "Report limit reset to the default." };
  },
};
