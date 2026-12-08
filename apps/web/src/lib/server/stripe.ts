import Stripe from "stripe";
import type { AppEnv } from "./env";

export function createStripeClient(env: Pick<AppEnv, "STRIPE_SECRET_KEY">): Stripe {
  return new Stripe(env.STRIPE_SECRET_KEY, {
    apiVersion: "2025-02-24.acacia",
    httpClient: Stripe.createFetchHttpClient(),
  });
}
