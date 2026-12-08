import { requireEnv, type AppEnv } from "$lib/server/env";
import { handleChannelReady } from "$lib/server/delivery-routes";
import { createAdminClient } from "$lib/server/supabase-admin";
import type { RequestHandler } from "./$types";

/** A channel became deliverable for this report. See $lib/server/delivery-routes.ts. */
export const POST: RequestHandler = ({ request, params, locals, platform }) =>
  handleChannelReady({
    request,
    reportId: params.id,
    userId: locals.user?.id ?? null,
    userClient: locals.supabase,
    queue: (platform?.env as Partial<AppEnv> | undefined)?.PUSH_QUEUE,
    getAdmin: () => createAdminClient(requireEnv(platform, ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"])),
  });
