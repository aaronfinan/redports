import { error, json } from "@sveltejs/kit";
import { parseInboundUpdate, verifyWebhookSecret } from "@redports/core";
import { handleTelegramUpdate } from "$lib/server/bot/telegram-bot";
import { requireEnv } from "$lib/server/env";
import { createAdminClient } from "$lib/server/supabase-admin";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = async ({ request, platform }) => {
  const env = requireEnv(platform, [
    "TELEGRAM_BOT_TOKEN",
    "TELEGRAM_WEBHOOK_SECRET",
    "CRED_ENCRYPTION_KEY",
    "PUBLIC_SITE_URL",
    "SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
  ]);

  const secret = request.headers.get("x-telegram-bot-api-secret-token");
  if (!verifyWebhookSecret(secret, env.TELEGRAM_WEBHOOK_SECRET)) {
    error(401, "Invalid Telegram webhook secret");
  }

  const update = parseInboundUpdate(await request.json());
  if (update) {
    const task = handleTelegramUpdate(createAdminClient(env), env, update);
    if (platform?.ctx) {
      platform.ctx.waitUntil(task);
    } else {
      await task;
    }
  }

  return json({ received: true });
};
