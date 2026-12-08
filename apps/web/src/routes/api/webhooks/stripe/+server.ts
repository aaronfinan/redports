import { error, json } from "@sveltejs/kit";
import Stripe from "stripe";
import { requireEnv } from "$lib/server/env";
import { createAdminClient } from "$lib/server/supabase-admin";
import { createStripeClient } from "$lib/server/stripe";
import { handleTipEvent, isEventProcessed, markEventProcessed } from "$lib/server/tip-webhook";
import type { RequestHandler } from "./$types";

/**
 * Stripe webhook for the tip jar. Subscribe the endpoint to:
 * checkout.session.completed, invoice.paid, customer.subscription.updated
 * and customer.subscription.deleted (checkout.session.async_payment_succeeded
 * is handled too, if added).
 */
export const POST: RequestHandler = async ({ request, platform }) => {
  const env = requireEnv(platform, [
    "STRIPE_SECRET_KEY",
    "STRIPE_WEBHOOK_SECRET",
    "SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
  ]);

  const signature = request.headers.get("stripe-signature");
  const body = await request.text();
  if (!signature) error(400, "Missing stripe-signature header");

  const stripe = createStripeClient(env);
  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(
      body,
      signature,
      env.STRIPE_WEBHOOK_SECRET,
      undefined,
      Stripe.createSubtleCryptoProvider(),
    );
  } catch {
    console.error("Stripe webhook signature verification failed");
    error(400, "Invalid signature");
  }

  const supabase = createAdminClient(env);

  if (await isEventProcessed(supabase, event.id)) {
    return json({ received: true, duplicate: true });
  }

  try {
    const outcome = await handleTipEvent(
      { supabase, retrieveSubscription: (id) => stripe.subscriptions.retrieve(id) },
      event,
    );
    await markEventProcessed(supabase, event);
    return json({ received: true, outcome });
  } catch (err) {
    // Log the event, never its payload (it holds customer details). A 500
    // makes Stripe retry; every write is idempotent.
    console.error(
      JSON.stringify({
        event: "stripe_webhook_failed",
        stripeEventId: event.id,
        type: event.type,
        errorClass: err instanceof Error ? err.name : typeof err,
      }),
    );
    error(500, "Webhook processing failed");
  }
};
