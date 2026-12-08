import { fail } from "@sveltejs/kit";
import { getAdminSupabase, requireAdmin } from "$lib/server/admin/auth";
import { inviteUser, parseInviteForm } from "$lib/server/admin/invites";
import { listAdminUsers } from "$lib/server/admin/users";
import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ locals, url, platform }) => {
  await requireAdmin(locals.supabase, locals.user!.id);

  const search = url.searchParams.get("q") ?? "";
  const page = Math.max(1, Number(url.searchParams.get("page") ?? "1") || 1);
  const limit = 25;
  const offset = (page - 1) * limit;

  const supabase = getAdminSupabase(platform);
  const usersResult = await listAdminUsers(supabase, { search, limit, offset });

  return {
    users: usersResult.users,
    total: usersResult.total,
    search,
    page,
    pageSize: limit,
  };
};

export const actions: Actions = {
  inviteUser: async ({ request, locals, platform, url }) => {
    const admin = await requireAdmin(locals.supabase, locals.user!.id);
    const supabase = getAdminSupabase(platform);
    const form = await request.formData();
    const parsed = parseInviteForm(form);

    if ("error" in parsed) {
      return fail(400, { inviteError: parsed.error });
    }

    const result = await inviteUser(supabase, {
      ...parsed,
      appliedBy: admin.userId,
      siteOrigin: url.origin,
    });

    if (!result.ok) {
      return fail(400, { inviteError: result.error });
    }

    return { inviteSuccess: result.message, invitedUserId: result.userId };
  },
};
