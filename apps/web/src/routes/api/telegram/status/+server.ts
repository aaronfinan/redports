import { handleTelegramStatus } from "$lib/server/delivery-routes";
import type { RequestHandler } from "./$types";

/** Whether this account's Telegram is linked. See $lib/server/delivery-routes.ts. */
export const POST: RequestHandler = ({ request, locals }) =>
  handleTelegramStatus({ request, userId: locals.user?.id ?? null, userClient: locals.supabase });
