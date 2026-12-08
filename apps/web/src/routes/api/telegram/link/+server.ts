import { requireEnv } from "$lib/server/env";
import { handleTelegramLink } from "$lib/server/delivery-routes";
import type { RequestHandler } from "./$types";

/** A fresh single-use Telegram deep link. See $lib/server/delivery-routes.ts. */
export const POST: RequestHandler = ({ request, locals, platform }) =>
  handleTelegramLink({
    request,
    userId: locals.user?.id ?? null,
    userClient: locals.supabase,
    env: requireEnv(platform, ["TELEGRAM_BOT_USERNAME"]),
  });
