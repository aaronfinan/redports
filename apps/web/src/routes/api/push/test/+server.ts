import { requireEnv, type AppEnv } from "$lib/server/env";
import { handlePushTest } from "$lib/server/push";
import { createAdminClient } from "$lib/server/supabase-admin";
import type { RequestHandler } from "./$types";

/** Queue a test notification. See $lib/server/push.ts. */
export const POST: RequestHandler = ({ request, locals, platform }) =>
  handlePushTest({
    request,
    userId: locals.user?.id ?? null,
    accessToken: locals.session?.access_token ?? null,
    queue: (platform?.env as Partial<AppEnv> | undefined)?.PUSH_QUEUE,
    getAdmin: () => createAdminClient(requireEnv(platform, ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"])),
  });
