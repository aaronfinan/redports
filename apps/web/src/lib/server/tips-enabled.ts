import type { AppEnv } from "./env";

type StripeEnv = Partial<Pick<AppEnv, "STRIPE_SECRET_KEY" | "STRIPE_WEBHOOK_SECRET" | "STRIPE_TIP_PRODUCT_ID">>;

/**
 * Whether the tip jar is switched on: true only when Stripe is fully set up
 * (secret key, webhook secret and the Tip product). Without the webhook
 * secret a tip could be taken but never recorded, so all three are needed.
 * When this is false every tip surface is hidden and the tip routes 404.
 */
export function stripeTipsConfigured(env: StripeEnv | undefined): boolean {
  return Boolean(env?.STRIPE_SECRET_KEY && env?.STRIPE_WEBHOOK_SECRET && env?.STRIPE_TIP_PRODUCT_ID);
}

export function tipsEnabled(platform: App.Platform | undefined): boolean {
  return stripeTipsConfigured(platform?.env as StripeEnv | undefined);
}
