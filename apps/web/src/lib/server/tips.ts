/**
 * Tip jar, server side: Stripe Checkout Session creation, the
 * checkout rate limit, the Stripe customer, and reading a user's tips.
 *
 * Checkout is hosted by Stripe (no Stripe.js on our pages), so the strict
 * CSP needs no Stripe exceptions. Nothing is recorded here: the webhook
 * (tip-webhook.ts) records payments.
 */
import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isActiveMonthlyTipStatus, type TipCurrency, type ValidTip } from "@redports/core";
import { sanitizeLocalRedirect } from "$lib/server/auth";

export const TIP_CHECKOUT_LIMIT = 5;
export const TIP_CHECKOUT_WINDOW_MS = 60 * 60 * 1000;

/** Appended to the account's statement descriptor prefix on one-off card charges. */
export const TIP_STATEMENT_DESCRIPTOR_SUFFIX = "TIP";

// ---------------------------------------------------------------------------
// Rate limit: 5 Checkout Sessions per user per hour
// ---------------------------------------------------------------------------

export interface CheckoutWindowState {
  windowStartedAt: string | null;
  count: number;
}

export type CheckoutWindowDecision =
  | { allowed: true; next: { windowStartedAt: string; count: number } }
  | { allowed: false; retryAfterSeconds: number };

/** Pure rate-limit step: a one-hour window that starts at the first checkout in it. */
export function nextCheckoutWindow(state: CheckoutWindowState, now: Date): CheckoutWindowDecision {
  const started = state.windowStartedAt ? new Date(state.windowStartedAt).getTime() : Number.NaN;
  const windowOpen = Number.isFinite(started) && now.getTime() - started < TIP_CHECKOUT_WINDOW_MS;

  if (!windowOpen) {
    return { allowed: true, next: { windowStartedAt: now.toISOString(), count: 1 } };
  }
  if (state.count < TIP_CHECKOUT_LIMIT) {
    return { allowed: true, next: { windowStartedAt: state.windowStartedAt!, count: state.count + 1 } };
  }
  return {
    allowed: false,
    retryAfterSeconds: Math.max(1, Math.ceil((started + TIP_CHECKOUT_WINDOW_MS - now.getTime()) / 1000)),
  };
}

/**
 * Claims one checkout slot with a conditional update on profiles (the
 * update only lands if nobody else changed the counter since we read it),
 * so concurrent requests can't both take the last slot. `admin` must be
 * the service-role client: users can't write these columns.
 */
export async function claimTipCheckoutSlot(
  admin: SupabaseClient,
  userId: string,
  now: Date = new Date(),
): Promise<{ ok: true } | { ok: false; retryAfterSeconds: number }> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { data: profile, error } = await admin
      .from("profiles")
      .select("last_tip_checkout_at, tip_checkouts_in_window")
      .eq("id", userId)
      .single();
    if (error || !profile) throw new Error("Could not read the tip checkout rate limit.");

    const state: CheckoutWindowState = {
      windowStartedAt: (profile.last_tip_checkout_at as string | null) ?? null,
      count: (profile.tip_checkouts_in_window as number | null) ?? 0,
    };
    const decision = nextCheckoutWindow(state, now);
    if (!decision.allowed) return { ok: false, retryAfterSeconds: decision.retryAfterSeconds };

    let update = admin
      .from("profiles")
      .update({
        last_tip_checkout_at: decision.next.windowStartedAt,
        tip_checkouts_in_window: decision.next.count,
      })
      .eq("id", userId)
      .eq("tip_checkouts_in_window", state.count);
    update =
      state.windowStartedAt === null
        ? update.is("last_tip_checkout_at", null)
        : update.eq("last_tip_checkout_at", state.windowStartedAt);

    const { data: claimed, error: updateError } = await update.select("id").maybeSingle();
    if (updateError) throw new Error("Could not update the tip checkout rate limit.");
    if (claimed) return { ok: true };
    // Lost a race with another request; read again and retry.
  }
  return { ok: false, retryAfterSeconds: 5 };
}

// ---------------------------------------------------------------------------
// Stripe customer
// ---------------------------------------------------------------------------

/**
 * Returns the user's Stripe customer, creating one with their account email
 * on the first tip. Saved with a conditional update so two first tips at
 * once end up on one stored customer.
 */
export async function ensureStripeCustomer(
  stripe: Stripe,
  admin: SupabaseClient,
  user: { id: string; email: string | null | undefined },
): Promise<string> {
  const { data: profile } = await admin
    .from("profiles")
    .select("stripe_customer_id, email")
    .eq("id", user.id)
    .single();

  const existing = (profile?.stripe_customer_id as string | null | undefined) ?? null;
  if (existing) return existing;

  const customer = await stripe.customers.create(
    {
      email: user.email ?? (profile?.email as string | undefined) ?? undefined,
      metadata: { user_id: user.id },
    },
    { idempotencyKey: `tip-customer:${user.id}` },
  );

  const { data: saved } = await admin
    .from("profiles")
    .update({ stripe_customer_id: customer.id })
    .eq("id", user.id)
    .is("stripe_customer_id", null)
    .select("stripe_customer_id")
    .maybeSingle();
  if (saved) return customer.id;

  const { data: winner } = await admin
    .from("profiles")
    .select("stripe_customer_id")
    .eq("id", user.id)
    .single();
  return (winner?.stripe_customer_id as string | null) ?? customer.id;
}

// ---------------------------------------------------------------------------
// Checkout Session
// ---------------------------------------------------------------------------

/** Only same-site dashboard pages may be the "cancel" destination. */
export function tipReturnPath(returnTo: unknown): string {
  const path = sanitizeLocalRedirect(typeof returnTo === "string" ? returnTo : null, "/dashboard");
  const pathname = path.split(/[?#]/)[0];
  if (pathname !== "/dashboard" && !pathname.startsWith("/dashboard/")) return "/dashboard";
  return path;
}

export interface TipCheckoutInput {
  tip: ValidTip;
  userId: string;
  customerId: string;
  productId: string;
  siteUrl: string;
  returnPath: string;
}

/** Parameters for the hosted Checkout Session. */
export function buildTipCheckoutParams(input: TipCheckoutInput): Stripe.Checkout.SessionCreateParams {
  const { tip, userId } = input;
  const siteUrl = input.siteUrl.replace(/\/+$/, "");
  const monthly = tip.interval === "monthly";
  const metadata = { kind: "tip", interval: tip.interval, user_id: userId };

  const priceData: Stripe.Checkout.SessionCreateParams.LineItem.PriceData = {
    currency: tip.currency,
    unit_amount: tip.amount,
    product: input.productId,
    ...(monthly ? { recurring: { interval: "month" as const } } : {}),
  };

  const cancelUrl = new URL(input.returnPath, siteUrl);
  cancelUrl.searchParams.set("tip", "cancelled");

  return {
    mode: monthly ? "subscription" : "payment",
    customer: input.customerId,
    client_reference_id: userId,
    metadata,
    line_items: [{ quantity: 1, price_data: priceData }],
    success_url: `${siteUrl}/tip/thanks?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: cancelUrl.toString(),
    ...(monthly
      ? {
          // Monthly charges use the Tip Product's statement descriptor.
          subscription_data: { metadata, description: "Monthly tip to Redports" },
        }
      : {
          payment_intent_data: {
            metadata,
            description: "Tip to Redports",
            statement_descriptor_suffix: TIP_STATEMENT_DESCRIPTOR_SUFFIX,
          },
        }),
  };
}

// ---------------------------------------------------------------------------
// Reading a user's tips
// ---------------------------------------------------------------------------

export interface TipHistoryRow {
  id: string;
  kind: "one_off" | "monthly";
  amount: number;
  currency: TipCurrency;
  paid_at: string;
}

export interface MonthlyTipRow {
  stripe_subscription_id: string;
  amount: number;
  currency: TipCurrency;
  status: string;
  cancel_at_period_end: boolean;
  current_period_end: string | null;
}

export interface TipSummary {
  hasTipped: boolean;
  activeMonthly: MonthlyTipRow | null;
  history: TipHistoryRow[];
  lastTipCurrency: TipCurrency | null;
}

/**
 * "Has tipped" means any row in tips, or an active monthly tip.
 * Works with the user's own client: RLS limits both tables to their rows.
 */
export async function loadTipSummary(
  supabase: SupabaseClient,
  userId: string,
  options: { historyLimit?: number } = {},
): Promise<TipSummary> {
  const [{ data: tips }, { data: monthly }] = await Promise.all([
    supabase
      .from("tips")
      .select("id, kind, amount, currency, paid_at")
      .eq("user_id", userId)
      .order("paid_at", { ascending: false })
      .limit(options.historyLimit ?? 24),
    supabase
      .from("monthly_tips")
      .select("stripe_subscription_id, amount, currency, status, cancel_at_period_end, current_period_end")
      .eq("user_id", userId)
      .order("created_at", { ascending: false }),
  ]);

  const history = (tips ?? []) as TipHistoryRow[];
  const activeMonthly =
    ((monthly ?? []) as MonthlyTipRow[]).find((row) => isActiveMonthlyTipStatus(row.status)) ?? null;

  return {
    hasTipped: history.length > 0 || activeMonthly !== null,
    activeMonthly,
    history,
    lastTipCurrency: history[0]?.currency ?? activeMonthly?.currency ?? null,
  };
}
