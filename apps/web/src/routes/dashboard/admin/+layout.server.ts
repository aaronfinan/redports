import { requireAdmin } from "$lib/server/admin/auth";
import type { LayoutServerLoad } from "./$types";

export const load: LayoutServerLoad = async ({ locals }) => {
  await requireAdmin(locals.supabase, locals.user!.id);
  return {};
};
