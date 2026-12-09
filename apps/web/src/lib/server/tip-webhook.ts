/**
 * Records tip payments from Stripe webhooks.
 *
 * - checkout.session.completed (metadata.kind = "tip"):
 *     payment mode      -> insert a one-off row into tips
 *     subscription mode -> upsert monthly_tips, and record the first month
 * - invoice.paid for a monthly tip -> insert a monthly row into tips
 * - customer.subscription.updated / .deleted -> update monthly_tips from the
 *     subscription as Stripe has it now (re-fetched, not the event payload)
 *
 * Every write is idempotent on a unique Stripe ID (checkout session,
 * invoice, subscription), so a retried or out-of-order event can't record a
 * payment twice. The route also skips event IDs already in stripe_events.
 */
import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";

export const HANDLED_TIP_EVENTS = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "invoice.paid",
  "customer.subscription.updated",
  "customer.subscription.deleted",
] as const;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface TipWebhookDeps {
  /** Service-role client. */
  supabase: SupabaseClient;
  retrieveSubscription: (id: string) => Promise<Stripe.Subscription>;
}

export type TipEventOutcome =
  | "recorded_one_off"
  | "recorded_monthly"
  | "recorded_invoice"
  | "updated_monthly"
  | "ignored";

function idOf(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null;
  return typeof value === "string" ? value : value.id;
}

function userIdFrom(...candidates: Array<string | null | undefined>): string | null {
  for (const candidate of candidates) {
    if (candidate && UUID_PATTERN.test(candidate)) return candidate;
  }
  return null;
}

function isoFromUnix(seconds: number | null | undefined): string | null {
  return typeof seconds === "number" ? new Date(seconds * 1000).toISOString() : null;
}

function check(result: { error: { message: string } | null }, what: string): void {
  // Thrown errors make the route answer 500, so Stripe retries the event.
  if (result.error) throw new Error(`Could not ${what}`);
}

/** Saves the customer on the profile if none is stored yet (it was created at checkout). */
async function rememberCustomer(supabase: SupabaseClient, userId: string, customerId: string | null) {
  if (!customerId) return;
  await supabase
    .from("profiles")
    .update({ stripe_customer_id: customerId })
    .eq("id", userId)
    .is("stripe_customer_id", null);
}

function monthlyTipRow(subscription: Stripe.Subscription, userId: string | null) {
  const item = subscription.items?.data?.[0];
  const amount = item?.price?.unit_amount ?? 0;
  const currency = (item?.price?.currency ?? subscription.currency ?? "").toLowerCase();
  const periodEnd =
    subscription.current_period_end ??
    (item as { current_period_end?: number } | undefined)?.current_period_end ??
    null;
  return {
    ...(userId ? { user_id: userId } : {}),
    stripe_subscription_id: subscription.id,
    stripe_customer_id: idOf(subscription.customer),
    amount,
    currency,
    status: subscription.status,
    cancel_at_period_end: Boolean(subscription.cancel_at_period_end),
    current_period_end: isoFromUnix(periodEnd),
    started_at: isoFromUnix(subscription.start_date) ?? new Date().toISOString(),
    ended_at: isoFromUnix(subscription.ended_at),
    updated_at: new Date().toISOString(),
  };
}

async function handleCheckoutCompleted(
  deps: TipWebhookDeps,
  session: Stripe.Checkout.Session,
  eventCreated: number,
): Promise<TipEventOutcome> {
  if (session.metadata?.kind !== "tip") return "ignored";
  const userId = userIdFrom(session.client_reference_id, session.metadata?.user_id);
  if (!userId) return "ignored";

  const { supabase } = deps;
  await rememberCustomer(supabase, userId, idOf(session.customer));
  const paidAt = isoFromUnix(eventCreated) ?? new Date().toISOString();

  if (session.mode === "payment") {
    if (session.payment_status !== "paid" || !session.amount_total || !session.currency) return "ignored";
    check(
      await supabase.from("tips").upsert(
        {
          user_id: userId,
          kind: "one_off",
          amount: session.amount_total,
          currency: session.currency.toLowerCase(),
          stripe_checkout_session_id: session.id,
          stripe_payment_intent_id: idOf(session.payment_intent),
          paid_at: paidAt,
        },
        { onConflict: "stripe_checkout_session_id", ignoreDuplicates: true },
      ),
      "record a one-off tip",
    );
    return "recorded_one_off";
  }

  if (session.mode === "subscription") {
    const subscriptionId = idOf(session.subscription);
    if (!subscriptionId) return "ignored";
    const subscription = await deps.retrieveSubscription(subscriptionId);
    check(
      await supabase
        .from("monthly_tips")
        .upsert(monthlyTipRow(subscription, userId), { onConflict: "stripe_subscription_id" }),
      "save a monthly tip",
    );

    // The first month. invoice.paid for the same invoice is then a no-op
    // (and vice versa), because both key on the invoice ID.
    const invoiceId = idOf(session.invoice);
    if (invoiceId && session.payment_status === "paid" && session.amount_total && session.currency) {
      check(
        await supabase.from("tips").upsert(
          {
            user_id: userId,
            kind: "monthly",
            amount: session.amount_total,
            currency: session.currency.toLowerCase(),
            stripe_invoice_id: invoiceId,
            stripe_subscription_id: subscriptionId,
            paid_at: paidAt,
          },
          { onConflict: "stripe_invoice_id", ignoreDuplicates: true },
        ),
        "record the first monthly tip",
      );
    }
    return "recorded_monthly";
  }

  return "ignored";
}

/**
 * The subscription an invoice belongs to, and that subscription's metadata
 * as copied onto the invoice. Webhook payloads follow the endpoint's API
 * version, not the client's: up to 2025-02-24.acacia they're on
 * `invoice.subscription` / `invoice.subscription_details`; from
 * 2025-03-31.basil they moved to `invoice.parent.subscription_details`.
 * Both shapes are read so a re-created endpoint can't silently drop tips.
 */
export function invoiceSubscription(invoice: Stripe.Invoice): {
  subscriptionId: string | null;
  metadata: Record<string, string> | null;
} {
  type DetailsShape = {
    subscription?: string | { id: string } | null;
    metadata?: Record<string, string> | null;
  } | null;
  const loose = invoice as unknown as {
    subscription?: string | { id: string } | null;
    subscription_details?: DetailsShape;
    parent?: { subscription_details?: DetailsShape } | null;
  };
  const nested = loose.parent?.subscription_details ?? null;
  return {
    subscriptionId: idOf(nested?.subscription) ?? idOf(loose.subscription),
    metadata: nested?.metadata ?? loose.subscription_details?.metadata ?? null,
  };
}

async function handleInvoicePaid(deps: TipWebhookDeps, invoice: Stripe.Invoice): Promise<TipEventOutcome> {
  const { subscriptionId, metadata } = invoiceSubscription(invoice);
  if (!subscriptionId || !invoice.id || !invoice.amount_paid) return "ignored";

  const { supabase } = deps;
  const { data: known } = await supabase
    .from("monthly_tips")
    .select("user_id")
    .eq("stripe_subscription_id", subscriptionId)
    .maybeSingle();

  // Before checkout.session.completed has arrived, the subscription's own
  // metadata (set at checkout) identifies a tip and its user.
  if (!known && metadata?.kind !== "tip") return "ignored";
  const userId = userIdFrom((known?.user_id as string | null | undefined) ?? null, metadata?.user_id);

  const paidAt = isoFromUnix(invoice.status_transitions?.paid_at) ?? new Date().toISOString();
  check(
    await supabase.from("tips").upsert(
      {
        user_id: userId,
        kind: "monthly",
        amount: invoice.amount_paid,
        currency: invoice.currency.toLowerCase(),
        stripe_invoice_id: invoice.id,
        stripe_subscription_id: subscriptionId,
        paid_at: paidAt,
      },
      { onConflict: "stripe_invoice_id", ignoreDuplicates: true },
    ),
    "record a monthly tip payment",
  );
  return "recorded_invoice";
}

/**
 * customer.subscription.updated / .deleted. Stripe doesn't promise event
 * order, so the payload may be older than what's already stored (an
 * "updated" arriving after the cancellation). The payload only names the
 * subscription; its current state is fetched from Stripe and written.
 */
async function handleSubscriptionChange(
  deps: TipWebhookDeps,
  payload: Stripe.Subscription,
): Promise<TipEventOutcome> {
  const { supabase } = deps;
  const { data: known } = await supabase
    .from("monthly_tips")
    .select("user_id")
    .eq("stripe_subscription_id", payload.id)
    .maybeSingle();
  if (!known && payload.metadata?.kind !== "tip") return "ignored";

  const subscription = await deps.retrieveSubscription(payload.id);
  if (!known && subscription.metadata?.kind !== "tip") return "ignored";

  const userId = userIdFrom(
    (known?.user_id as string | null | undefined) ?? null,
    subscription.metadata?.user_id,
  );
  check(
    await supabase
      .from("monthly_tips")
      .upsert(monthlyTipRow(subscription, userId), { onConflict: "stripe_subscription_id" }),
    "update a monthly tip",
  );
  return "updated_monthly";
}

export async function handleTipEvent(deps: TipWebhookDeps, event: Stripe.Event): Promise<TipEventOutcome> {
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
      return handleCheckoutCompleted(deps, event.data.object, event.created);
    case "invoice.paid":
      return handleInvoicePaid(deps, event.data.object);
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      return handleSubscriptionChange(deps, event.data.object);
    default:
      return "ignored";
  }
}

/** True if this Stripe event was already processed (stripe_events). */
export async function isEventProcessed(supabase: SupabaseClient, eventId: string): Promise<boolean> {
  const { data, error } = await supabase.from("stripe_events").select("id").eq("id", eventId).maybeSingle();
  if (error) throw new Error("Could not check processed Stripe events");
  return Boolean(data);
}

/** Marks a Stripe event processed. Duplicate inserts from a concurrent retry are ignored. */
export async function markEventProcessed(supabase: SupabaseClient, event: Pick<Stripe.Event, "id" | "type">) {
  check(
    await supabase
      .from("stripe_events")
      .upsert({ id: event.id, type: event.type }, { onConflict: "id", ignoreDuplicates: true }),
    "mark the Stripe event processed",
  );
}
