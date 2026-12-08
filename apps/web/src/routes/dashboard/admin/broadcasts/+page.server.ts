import { fail } from "@sveltejs/kit";
import { createAndQueueBroadcast, getBroadcastDetail, listBroadcasts } from "$lib/server/admin/broadcasts";
import { getAdminSupabase, requireAdmin } from "$lib/server/admin/auth";
import { requireEnv } from "$lib/server/env";
import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ locals, url, platform }) => {
  await requireAdmin(locals.supabase, locals.user!.id);
  const supabase = getAdminSupabase(platform);
  const broadcasts = await listBroadcasts(supabase);

  const selectedId = url.searchParams.get("id");
  const selected = selectedId ? await getBroadcastDetail(supabase, selectedId) : null;

  return {
    broadcasts,
    selected,
  };
};

export const actions: Actions = {
  sendBroadcast: async ({ request, locals, platform }) => {
    const admin = await requireAdmin(locals.supabase, locals.user!.id);
    const env = requireEnv(platform, ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "BROADCAST_QUEUE"]);
    const supabase = getAdminSupabase(platform);
    const form = await request.formData();
    const title = String(form.get("title") ?? "");
    const message = String(form.get("message") ?? "");

    const result = await createAndQueueBroadcast(supabase, env, {
      title,
      message,
      createdBy: admin.userId,
    });

    if (!result.ok) {
      return fail(400, { error: result.error });
    }

    return {
      success: `Broadcast queued to ${result.queued} recipient(s). ${result.skipped} skipped.`,
      broadcastId: result.broadcastId,
    };
  },
};
