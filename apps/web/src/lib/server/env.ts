/**
 * Typed access to Worker secrets/vars (event.platform.env). Cloudflare
 * secrets aren't available at module load time in every context, so this is
 * a plain accessor with a clear error message rather than a global.
 */
import type { Queue } from "@cloudflare/workers-types";
import type { PushSendMessage } from "@redports/core";
export interface AppEnv {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;

  STRIPE_SECRET_KEY: string;
  STRIPE_WEBHOOK_SECRET: string;
  /** The one "Tip" Product in Stripe; Checkout amounts are always dynamic. */
  STRIPE_TIP_PRODUCT_ID: string;

  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_WEBHOOK_SECRET: string;
  TELEGRAM_BOT_USERNAME: string;

  CRED_ENCRYPTION_KEY: string;
  PUBLIC_SITE_URL: string;
  BROADCAST_QUEUE: Queue<{ deliveryId: string }>;
  /** `redports-push-sends`: test and report-added pushes, sent by the ingest Worker. */
  PUSH_QUEUE: Queue<PushSendMessage>;
}

export function requireEnv(
  platform: App.Platform | undefined,
  keys: (keyof AppEnv)[],
): AppEnv {
  const env = platform?.env as Partial<AppEnv> | undefined;
  if (!env) {
    throw new Error(
      "platform.env is unavailable - run via `wrangler dev` / `vite dev` with adapter-cloudflare, not a plain Node server.",
    );
  }
  const missing = keys.filter((key) => !env[key]);
  if (missing.length > 0) {
    throw new Error(`Missing required env vars: ${missing.join(", ")}`);
  }
  return env as AppEnv;
}
