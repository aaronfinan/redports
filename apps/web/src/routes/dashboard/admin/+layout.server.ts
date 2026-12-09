import { requireAdmin } from "$lib/server/admin/auth";
import type { LayoutServerLoad } from "./$types";

/** Admins only, signed in with two-factor (see requireAdmin). */
export const load: LayoutServerLoad = async ({ locals, url }) => {
  await requireAdmin(locals.supabase, locals.user!.id, url.pathname);
  return {};
};
