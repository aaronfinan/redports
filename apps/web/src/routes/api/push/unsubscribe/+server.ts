import { requireEnv } from "$lib/server/env";
import { handlePushUnsubscribe } from "$lib/server/push";
import { createAdminClient } from "$lib/server/supabase-admin";
import type { RequestHandler } from "./$types";

/** Remove this device's push subscription. See $lib/server/push.ts. */
export const POST: RequestHandler = ({ request, locals, platform }) =>
  handlePushUnsubscribe({
    request,
    userId: locals.user?.id ?? null,
    accessToken: locals.session?.access_token ?? null,
    getAdmin: () => createAdminClient(requireEnv(platform, ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"])),
  });
