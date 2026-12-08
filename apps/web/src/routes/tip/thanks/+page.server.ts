import { error } from "@sveltejs/kit";
import { isTipCurrency } from "@redports/core";
import { requireEnv } from "$lib/server/env";
import { createStripeClient } from "$lib/server/stripe";
import { tipsEnabled } from "$lib/server/tips-enabled";
import type { PageServerLoad } from "./$types";

const SESSION_ID_PATTERN = /^cs_(test|live)_[A-Za-z0-9]{10,200}$/;

export type TipThanksState = "paid" | "processing" | "not_completed" | "unknown";

/**
 * Reads the Checkout Session from Stripe to show the right message. It
 * records nothing: the Stripe webhook records the tip.
 */
export const load: PageServerLoad = async ({ url, locals, platform }) => {
  if (!tipsEnabled(platform)) error(404, "Not found");
  const sessionId = url.searchParams.get("session_id") ?? "";
  const unknown = { state: "unknown" as TipThanksState, amount: null, currency: null, monthly: false };
  if (!SESSION_ID_PATTERN.test(sessionId)) return unknown;

  try {
    const env = requireEnv(platform, ["STRIPE_SECRET_KEY"]);
    const session = await createStripeClient(env).checkout.sessions.retrieve(sessionId);

    // Only the person who started it sees the amount.
    if (session.client_reference_id !== locals.user!.id || session.metadata?.kind !== "tip") return unknown;

    const currency = session.currency?.toLowerCase() ?? null;
    const state: TipThanksState =
      session.status === "complete"
        ? session.payment_status === "unpaid"
          ? "processing"
          : "paid"
        : "not_completed";

    return {
      state,
      amount: session.amount_total ?? null,
      currency: isTipCurrency(currency) ? currency : null,
      monthly: session.mode === "subscription",
    };
  } catch {
    return unknown;
  }
};
