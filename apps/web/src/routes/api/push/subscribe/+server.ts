import { PUBLIC_VAPID_PUBLIC_KEY } from "$env/static/public";
import { requireEnv } from "$lib/server/env";
import { handlePushSubscribe } from "$lib/server/push";
import { createAdminClient } from "$lib/server/supabase-admin";
import type { RequestHandler } from "./$types";

/** Save this device's push subscription. See $lib/server/push.ts. */
export const POST: RequestHandler = ({ request, locals, platform }) =>
  handlePushSubscribe({
    request,
    userId: locals.user?.id ?? null,
    accessToken: locals.session?.access_token ?? null,
    vapidPublicKey: PUBLIC_VAPID_PUBLIC_KEY,
    getAdmin: () => createAdminClient(requireEnv(platform, ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"])),
  });
