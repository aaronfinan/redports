import { requireEnv, workerEnvOrUndefined } from "$lib/server/env";
import { handlePushTest } from "$lib/server/push";
import { createAdminClient } from "$lib/server/supabase-admin";
import type { RequestHandler } from "./$types";

/** Queue a test notification. See $lib/server/push.ts. */
export const POST: RequestHandler = ({ request, locals }) =>
  handlePushTest({
    request,
    userId: locals.user?.id ?? null,
    accessToken: locals.session?.access_token ?? null,
    queue: workerEnvOrUndefined()?.PUSH_QUEUE,
    getAdmin: () => createAdminClient(requireEnv(["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"])),
  });
