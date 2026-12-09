import { error, isHttpError, isRedirect, redirect } from "@sveltejs/kit";
import { requireEnv } from "$lib/server/env";
import { billingErrorMessage } from "$lib/server/stripe-errors";
import { createStripeClient } from "$lib/server/stripe";
import { tipsEnabled } from "$lib/server/tips-enabled";
import type { RequestHandler } from "./$types";

/**
 * Opens the Stripe Customer Portal so someone can cancel a monthly tip or
 * update its card. Configure the Portal in Stripe for exactly that:
 * cancellation and payment-method updates, no plan or quantity changes.
 */
export const GET: RequestHandler = async ({ locals }) => {
  if (!tipsEnabled()) error(404, "Not found");
  if (!locals.user) redirect(303, "/login?redirectTo=/dashboard/account");

  let env;
  try {
    env = requireEnv(["STRIPE_SECRET_KEY", "PUBLIC_SITE_URL"]);
  } catch (err) {
    error(503, billingErrorMessage(err));
  }

  const { data: profile } = await locals.supabase
    .from("profiles")
    .select("stripe_customer_id")
    .eq("id", locals.user.id)
    .single();

  const customerId = profile?.stripe_customer_id as string | null | undefined;
  if (!customerId) {
    error(400, "There's nothing to manage yet. Monthly tips show up here once started.");
  }

  try {
    const stripe = createStripeClient(env);
    const session = await stripe.billingPortal.sessions.create({
      customer: customerId,
      return_url: `${env.PUBLIC_SITE_URL}/dashboard/account#tip-jar`,
    });
    if (!session.url) error(502, "Couldn't open Stripe. Try again.");
    // Stripe hosts the portal; SvelteKit 3 needs external redirects allowed.
    redirect(303, session.url, { external: true });
  } catch (err) {
    if (isRedirect(err) || isHttpError(err)) throw err;
    console.error(
      JSON.stringify({ event: "billing_portal_failed", errorClass: err instanceof Error ? err.name : typeof err }),
    );
    error(502, billingErrorMessage(err));
  }
};
