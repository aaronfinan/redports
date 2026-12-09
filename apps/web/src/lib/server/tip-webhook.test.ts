import type Stripe from "stripe";
import { describe, expect, it, vi } from "vitest";
import { createSupabaseStub, type StubResolver } from "./testing/supabase-stub";
import { handleTipEvent, invoiceSubscription, isEventProcessed, markEventProcessed } from "./tip-webhook";

const USER = "6f1e2d3c-4b5a-4987-8a6b-5c4d3e2f1a0b";

function event(type: string, object: unknown): Stripe.Event {
  return { id: "evt_1", type, created: 1_796_000_000, data: { object } } as unknown as Stripe.Event;
}

const subscription = {
  id: "sub_1",
  customer: "cus_1",
  status: "active",
  cancel_at_period_end: false,
  current_period_end: 1_798_000_000,
  start_date: 1_796_000_000,
  ended_at: null,
  metadata: { kind: "tip", user_id: USER },
  items: { data: [{ price: { unit_amount: 1000, currency: "gbp" } }] },
} as unknown as Stripe.Subscription;

function deps(resolve: StubResolver = () => undefined) {
  const stub = createSupabaseStub(resolve);
  return { ...stub, deps: { supabase: stub.client, retrieveSubscription: vi.fn().mockResolvedValue(subscription) } };
}

describe("handleTipEvent", () => {
  it("records a paid one-off tip, idempotent on the checkout session", async () => {
    const { deps: d, calls } = deps();
    const outcome = await handleTipEvent(
      d,
      event("checkout.session.completed", {
        id: "cs_1",
        mode: "payment",
        payment_status: "paid",
        amount_total: 1000,
        currency: "GBP",
        customer: "cus_1",
        payment_intent: "pi_1",
        client_reference_id: USER,
        metadata: { kind: "tip", user_id: USER },
      }),
    );
    expect(outcome).toBe("recorded_one_off");
    const insert = calls.find((call) => call.table === "tips")!;
    expect(insert.op).toBe("upsert");
    expect(insert.values).toMatchObject({
      user_id: USER,
      kind: "one_off",
      amount: 1000,
      currency: "gbp",
      stripe_checkout_session_id: "cs_1",
      stripe_payment_intent_id: "pi_1",
    });
    expect(insert.options).toEqual({ onConflict: "stripe_checkout_session_id", ignoreDuplicates: true });
    const customer = calls.find((call) => call.table === "profiles")!;
    expect(customer.filters).toContainEqual(["stripe_customer_id:is", null]);
  });

  it("ignores unpaid sessions and non-tip sessions", async () => {
    const { deps: d, calls } = deps();
    expect(
      await handleTipEvent(
        d,
        event("checkout.session.completed", {
          id: "cs_1",
          mode: "payment",
          payment_status: "unpaid",
          amount_total: 1000,
          currency: "gbp",
          client_reference_id: USER,
          metadata: { kind: "tip" },
        }),
      ),
    ).toBe("ignored");
    expect(
      await handleTipEvent(
        d,
        event("checkout.session.completed", { id: "cs_2", mode: "payment", metadata: {}, client_reference_id: USER }),
      ),
    ).toBe("ignored");
    expect(calls.filter((call) => call.table === "tips")).toHaveLength(0);
  });

  it("ignores a tip session without a valid user id", async () => {
    const { deps: d } = deps();
    expect(
      await handleTipEvent(
        d,
        event("checkout.session.completed", {
          id: "cs_1",
          mode: "payment",
          payment_status: "paid",
          metadata: { kind: "tip", user_id: "not-a-uuid" },
          client_reference_id: "also-not",
        }),
      ),
    ).toBe("ignored");
  });

  it("records a monthly tip and its first invoice, keyed on the invoice", async () => {
    const { deps: d, calls } = deps();
    const outcome = await handleTipEvent(
      d,
      event("checkout.session.completed", {
        id: "cs_1",
        mode: "subscription",
        payment_status: "paid",
        amount_total: 1000,
        currency: "gbp",
        customer: "cus_1",
        subscription: "sub_1",
        invoice: "in_1",
        client_reference_id: USER,
        metadata: { kind: "tip", user_id: USER },
      }),
    );
    expect(outcome).toBe("recorded_monthly");
    const monthly = calls.find((call) => call.table === "monthly_tips")!;
    expect(monthly.values).toMatchObject({
      user_id: USER,
      stripe_subscription_id: "sub_1",
      amount: 1000,
      currency: "gbp",
      status: "active",
    });
    const tip = calls.find((call) => call.table === "tips")!;
    expect(tip.values).toMatchObject({ kind: "monthly", stripe_invoice_id: "in_1", stripe_subscription_id: "sub_1" });
    expect(tip.options).toEqual({ onConflict: "stripe_invoice_id", ignoreDuplicates: true });
  });

  it("records invoice.paid for a known monthly tip with the same invoice key (dedupes the first month)", async () => {
    const { deps: d, calls } = deps((call) =>
      call.table === "monthly_tips" && call.op === "select" ? { data: { user_id: USER }, error: null } : undefined,
    );
    const outcome = await handleTipEvent(
      d,
      event("invoice.paid", {
        id: "in_1",
        subscription: "sub_1",
        amount_paid: 1000,
        currency: "gbp",
        status_transitions: { paid_at: 1_796_000_100 },
      }),
    );
    expect(outcome).toBe("recorded_invoice");
    const tip = calls.find((call) => call.table === "tips")!;
    expect(tip.values).toMatchObject({ user_id: USER, kind: "monthly", stripe_invoice_id: "in_1" });
    expect(tip.options).toEqual({ onConflict: "stripe_invoice_id", ignoreDuplicates: true });
  });

  it("records invoice.paid that arrives before checkout.session.completed, using subscription metadata", async () => {
    const { deps: d, calls } = deps();
    const outcome = await handleTipEvent(
      d,
      event("invoice.paid", {
        id: "in_1",
        subscription: "sub_1",
        amount_paid: 1000,
        currency: "gbp",
        subscription_details: { metadata: { kind: "tip", user_id: USER } },
      }),
    );
    expect(outcome).toBe("recorded_invoice");
    expect(calls.find((call) => call.table === "tips")!.values).toMatchObject({ user_id: USER });
  });

  it("reads the 2025-03-31.basil invoice shape (invoice.parent.subscription_details)", async () => {
    const { deps: d, calls } = deps();
    const outcome = await handleTipEvent(
      d,
      event("invoice.paid", {
        id: "in_2",
        amount_paid: 1000,
        currency: "gbp",
        parent: {
          type: "subscription_details",
          subscription_details: { subscription: "sub_2", metadata: { kind: "tip", user_id: USER } },
        },
      }),
    );
    expect(outcome).toBe("recorded_invoice");
    expect(calls.find((call) => call.table === "monthly_tips")!.filters).toEqual([["stripe_subscription_id", "sub_2"]]);
    expect(calls.find((call) => call.table === "tips")!.values).toMatchObject({
      user_id: USER,
      stripe_invoice_id: "in_2",
      stripe_subscription_id: "sub_2",
    });
  });

  it("invoiceSubscription supports both invoice shapes and expanded subscriptions", () => {
    expect(
      invoiceSubscription({
        subscription: "sub_old",
        subscription_details: { metadata: { kind: "tip" } },
      } as never),
    ).toEqual({ subscriptionId: "sub_old", metadata: { kind: "tip" } });
    expect(
      invoiceSubscription({
        parent: { subscription_details: { subscription: { id: "sub_new" }, metadata: { kind: "tip" } } },
      } as never),
    ).toEqual({ subscriptionId: "sub_new", metadata: { kind: "tip" } });
    expect(invoiceSubscription({ parent: null } as never)).toEqual({ subscriptionId: null, metadata: null });
  });

  it("ignores invoices that aren't tips, and zero-amount invoices", async () => {
    const { deps: d, calls } = deps();
    expect(
      await handleTipEvent(d, event("invoice.paid", { id: "in_x", subscription: "sub_other", amount_paid: 500, currency: "usd" })),
    ).toBe("ignored");
    expect(
      await handleTipEvent(
        d,
        event("invoice.paid", {
          id: "in_y",
          subscription: "sub_1",
          amount_paid: 0,
          currency: "gbp",
          subscription_details: { metadata: { kind: "tip" } },
        }),
      ),
    ).toBe("ignored");
    expect(calls.filter((call) => call.table === "tips")).toHaveLength(0);
  });

  it("updates a monthly tip on subscription changes from the subscription Stripe has now", async () => {
    const { deps: d, calls } = deps();
    const canceled = { ...subscription, status: "canceled", ended_at: 1_797_000_000 } as unknown as Stripe.Subscription;
    d.retrieveSubscription.mockResolvedValue(canceled);
    expect(await handleTipEvent(d, event("customer.subscription.deleted", canceled))).toBe("updated_monthly");
    expect(d.retrieveSubscription).toHaveBeenCalledWith("sub_1");
    expect(calls.find((call) => call.op === "upsert")!.values).toMatchObject({ status: "canceled" });
  });

  it("doesn't let a stale \"updated\" event undo a cancellation", async () => {
    const { deps: d, calls } = deps((call) =>
      call.table === "monthly_tips" && call.op === "select" ? { data: { user_id: USER }, error: null } : undefined,
    );
    // The payload still says active; Stripe now says canceled.
    d.retrieveSubscription.mockResolvedValue({
      ...subscription,
      status: "canceled",
      ended_at: 1_797_000_000,
    } as unknown as Stripe.Subscription);
    expect(await handleTipEvent(d, event("customer.subscription.updated", subscription))).toBe("updated_monthly");
    expect(calls.find((call) => call.op === "upsert")!.values).toMatchObject({
      status: "canceled",
      user_id: USER,
      ended_at: new Date(1_797_000_000 * 1000).toISOString(),
    });
  });

  it("ignores other subscriptions without asking Stripe", async () => {
    const other = deps();
    expect(
      await handleTipEvent(other.deps, event("customer.subscription.updated", { ...subscription, metadata: {} })),
    ).toBe("ignored");
    expect(other.deps.retrieveSubscription).not.toHaveBeenCalled();
    expect(other.calls.some((call) => call.op === "upsert")).toBe(false);
  });

  it("ignores unrelated event types", async () => {
    const { deps: d, calls } = deps();
    expect(await handleTipEvent(d, event("charge.refunded", {}))).toBe("ignored");
    expect(calls).toHaveLength(0);
  });

  it("throws on a database error so Stripe retries", async () => {
    const { deps: d } = deps((call) =>
      call.table === "tips" ? { data: null, error: { message: "boom" } } : undefined,
    );
    await expect(
      handleTipEvent(
        d,
        event("checkout.session.completed", {
          id: "cs_1",
          mode: "payment",
          payment_status: "paid",
          amount_total: 1000,
          currency: "gbp",
          client_reference_id: USER,
          metadata: { kind: "tip" },
        }),
      ),
    ).rejects.toThrow();
  });
});

describe("stripe_events idempotency", () => {
  it("detects processed events", async () => {
    const seen = createSupabaseStub(() => ({ data: { id: "evt_1" }, error: null }));
    expect(await isEventProcessed(seen.client, "evt_1")).toBe(true);
    const fresh = createSupabaseStub(() => ({ data: null, error: null }));
    expect(await isEventProcessed(fresh.client, "evt_2")).toBe(false);
  });

  it("marks events processed, ignoring a concurrent duplicate", async () => {
    const { client, calls } = createSupabaseStub();
    await markEventProcessed(client, { id: "evt_1", type: "invoice.paid" });
    expect(calls[0]).toMatchObject({
      table: "stripe_events",
      op: "upsert",
      values: { id: "evt_1", type: "invoice.paid" },
      options: { onConflict: "id", ignoreDuplicates: true },
    });
  });
});
