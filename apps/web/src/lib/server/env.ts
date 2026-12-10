/**
 * Typed access to Worker secrets/vars. SvelteKit 3's Cloudflare adapter no
 * longer passes them on `event.platform`; they come from the
 * `cloudflare:workers` module instead (emulated by the adapter in dev).
 * This stays a plain accessor with a clear error message rather than a global.
 */
import type { Queue } from "@cloudflare/workers-types";
import type { PushSendMessage } from "@redports/core";
import { env as workerEnv } from "cloudflare:workers";
import type { EmailSender } from "$lib/server/security-email";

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
  /** Cloudflare Email Service `send_email` binding, for security notices and share emails. Optional. */
  EMAIL?: EmailSender;
}

/**
 * The Worker env, or undefined when there is none (a plain Node server, or
 * a prerendered route, where the adapter's stand-in module throws).
 */
export function workerEnvOrUndefined(): Partial<AppEnv> | undefined {
  try {
    const env = workerEnv as unknown as Partial<AppEnv> | undefined;
    // Touch a key so the adapter's stand-in throws here rather than later.
    void env?.SUPABASE_URL;
    return env;
  } catch {
    return undefined;
  }
}

export function requireEnv(keys: (keyof AppEnv)[]): AppEnv {
  const env = workerEnvOrUndefined();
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
