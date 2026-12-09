import { fail } from "@sveltejs/kit";
import { isBroadcastAudience, isBroadcastEmailKind } from "@redports/core";
import { createAndQueueBroadcast, getBroadcastDetail, listBroadcasts } from "$lib/server/admin/broadcasts";
import { getAdminSupabase, requireAdmin } from "$lib/server/admin/auth";
import { requireEnv } from "$lib/server/env";
import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ locals, url }) => {
  await requireAdmin(locals.supabase, locals.user!.id);
  const supabase = getAdminSupabase();
  const broadcasts = await listBroadcasts(supabase);

  const selectedId = url.searchParams.get("id");
  const selected = selectedId ? await getBroadcastDetail(supabase, selectedId) : null;

  return {
    broadcasts,
    selected,
  };
};

export const actions: Actions = {
  sendBroadcast: async ({ request, locals }) => {
    const admin = await requireAdmin(locals.supabase, locals.user!.id);
    const env = requireEnv(["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "BROADCAST_QUEUE"]);
    const supabase = getAdminSupabase();
    const form = await request.formData();
    const title = String(form.get("title") ?? "");
    const message = String(form.get("message") ?? "");
    const audience = form.get("audience") ?? "app";
    if (!isBroadcastAudience(audience)) {
      return fail(400, { error: "Choose where the broadcast goes." });
    }
    const emailKind = form.get("emailKind") ?? "feature";
    if (audience === "email" && !isBroadcastEmailKind(emailKind)) {
      return fail(400, { error: "Choose feature news or a service notice." });
    }

    const result = await createAndQueueBroadcast(supabase, env, {
      title,
      message,
      createdBy: admin.userId,
      audience,
      emailKind: audience === "email" && isBroadcastEmailKind(emailKind) ? emailKind : undefined,
    });

    if (!result.ok) {
      return fail(400, { error: result.error });
    }

    return {
      success: `${audience === "email" ? (emailKind === "service" ? "Service notice" : "Feature email") : "Broadcast"} queued to ${result.queued} recipient(s). ${result.skipped} skipped.`,
      broadcastId: result.broadcastId,
    };
  },
};
