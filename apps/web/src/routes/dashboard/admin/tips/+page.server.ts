import { getAdminSupabase, requireAdmin } from "$lib/server/admin/auth";
import { loadTipsOverview } from "$lib/server/admin/tips";
import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ locals, platform }) => {
  await requireAdmin(locals.supabase, locals.user!.id);
  const supabase = getAdminSupabase(platform);
  return { overview: await loadTipsOverview(supabase, { months: 12 }) };
};
