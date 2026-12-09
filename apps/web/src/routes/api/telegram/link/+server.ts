import { requireEnv } from "$lib/server/env";
import { handleTelegramLink } from "$lib/server/delivery-routes";
import { createAdminClient } from "$lib/server/supabase-admin";
import type { RequestHandler } from "./$types";

/** A fresh single-use Telegram deep link. See $lib/server/delivery-routes.ts. */
export const POST: RequestHandler = ({ request, locals }) =>
  handleTelegramLink({
    request,
    userId: locals.user?.id ?? null,
    userClient: locals.supabase,
    env: requireEnv(["TELEGRAM_BOT_USERNAME"]),
    getAdmin: () => createAdminClient(requireEnv(["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"])),
  });
