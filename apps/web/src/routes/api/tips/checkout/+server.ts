import { json } from "@sveltejs/kit";
import { validateTipRequest } from "@redports/core";
import { checkSameOriginJson, readJsonObject } from "$lib/server/api-guard";
import { requireEnv } from "$lib/server/env";
import { createStripeClient } from "$lib/server/stripe";
import { billingErrorMessage } from "$lib/server/stripe-errors";
import { createAdminClient } from "$lib/server/supabase-admin";
import { tipsEnabled } from "$lib/server/tips-enabled";
import {
  buildTipCheckoutParams,
  claimTipCheckoutSlot,
  ensureStripeCustomer,
  loadTipSummary,
  tipReturnPath,
} from "$lib/server/tips";
import type { RequestHandler } from "./$types";

const NO_STORE = { "Cache-Control": "no-store" };

function fail(status: number, message: string, headers: Record<string, string> = {}) {
  return json({ error: message }, { status, headers: { ...NO_STORE, ...headers } });
}

/**
 * Starts a tip: body `{ amount, currency, interval, returnTo? }`, amount in
 * major units ("10", "12.50"). Answers `{ url }` for Stripe's hosted
 * Checkout; the browser then navigates there.
 */
export const POST: RequestHandler = async ({ request, locals, platform }) => {
  if (!tipsEnabled(platform)) return fail(404, "Not found.");
  const guard = checkSameOriginJson(request);
  if (guard) return fail(guard.status, guard.message);
  if (!locals.user) return fail(401, "Log in to leave a tip.");

  const body = await readJsonObject(request);
  if (!body) return fail(400, "Send the tip as JSON.");

  const validation = validateTipRequest({
    amount: body.amount,
    currency: body.currency,
    interval: body.interval,
  });
  if (!validation.ok) return fail(400, validation.error);
  const { tip } = validation;

  let env;
  try {
    env = requireEnv(platform, [
      "STRIPE_SECRET_KEY",
      "STRIPE_TIP_PRODUCT_ID",
      "PUBLIC_SITE_URL",
      "SUPABASE_URL",
      "SUPABASE_SERVICE_ROLE_KEY",
    ]);
  } catch (err) {
    return fail(503, billingErrorMessage(err));
  }

  const userId = locals.user.id;

  if (tip.interval === "monthly") {
    const summary = await loadTipSummary(locals.supabase, userId, { historyLimit: 1 });
    if (summary.activeMonthly) {
      return fail(409, "You already tip monthly. Thank you! You can change it from Account → Tip jar.");
    }
  }

  const admin = createAdminClient(env);
  try {
    const slot = await claimTipCheckoutSlot(admin, userId);
    if (!slot.ok) {
      return fail(429, "Too many tries in the last hour. Try again a little later.", {
        "Retry-After": String(slot.retryAfterSeconds),
      });
    }

    const stripe = createStripeClient(env);
    const customerId = await ensureStripeCustomer(stripe, admin, { id: userId, email: locals.user.email });
    const session = await stripe.checkout.sessions.create(
      buildTipCheckoutParams({
        tip,
        userId,
        customerId,
        productId: env.STRIPE_TIP_PRODUCT_ID,
        siteUrl: env.PUBLIC_SITE_URL,
        returnPath: tipReturnPath(body.returnTo),
      }),
    );
    if (!session.url) return fail(502, "Stripe didn't return a checkout page. Try again.");
    return json({ url: session.url }, { headers: NO_STORE });
  } catch (err) {
    console.error(
      JSON.stringify({ event: "tip_checkout_failed", errorClass: err instanceof Error ? err.name : typeof err }),
    );
    return fail(502, billingErrorMessage(err));
  }
};
