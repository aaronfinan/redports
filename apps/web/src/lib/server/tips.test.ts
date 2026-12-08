import type Stripe from "stripe";
import { describe, expect, it, vi } from "vitest";
import { createSupabaseStub } from "./testing/supabase-stub";
import {
  TIP_CHECKOUT_LIMIT,
  TIP_CHECKOUT_WINDOW_MS,
  buildTipCheckoutParams,
  claimTipCheckoutSlot,
  ensureStripeCustomer,
  loadTipSummary,
  nextCheckoutWindow,
  tipReturnPath,
} from "./tips";

const now = new Date("2026-12-08T12:00:00Z");
const USER = "6f1e2d3c-4b5a-4987-8a6b-5c4d3e2f1a0b";

describe("nextCheckoutWindow", () => {
  it("opens a new window on the first checkout", () => {
    expect(nextCheckoutWindow({ windowStartedAt: null, count: 0 }, now)).toEqual({
      allowed: true,
      next: { windowStartedAt: now.toISOString(), count: 1 },
    });
  });

  it("allows up to the limit inside the window, then refuses with Retry-After", () => {
    const started = new Date(now.getTime() - 10 * 60 * 1000).toISOString();
    expect(nextCheckoutWindow({ windowStartedAt: started, count: TIP_CHECKOUT_LIMIT - 1 }, now)).toEqual({
      allowed: true,
      next: { windowStartedAt: started, count: TIP_CHECKOUT_LIMIT },
    });
    expect(nextCheckoutWindow({ windowStartedAt: started, count: TIP_CHECKOUT_LIMIT }, now)).toEqual({
      allowed: false,
      retryAfterSeconds: 50 * 60,
    });
  });

  it("resets after an hour", () => {
    const started = new Date(now.getTime() - TIP_CHECKOUT_WINDOW_MS).toISOString();
    expect(nextCheckoutWindow({ windowStartedAt: started, count: 99 }, now)).toMatchObject({
      allowed: true,
      next: { count: 1 },
    });
  });
});

describe("claimTipCheckoutSlot", () => {
  it("claims a slot with a conditional update on the counter it read", async () => {
    const { client, calls } = createSupabaseStub((call) =>
      call.op === "select"
        ? { data: { last_tip_checkout_at: null, tip_checkouts_in_window: 0 }, error: null }
        : { data: { id: USER }, error: null },
    );
    await expect(claimTipCheckoutSlot(client, USER, now)).resolves.toEqual({ ok: true });
    const update = calls.find((call) => call.op === "update")!;
    expect(update.values).toEqual({ last_tip_checkout_at: now.toISOString(), tip_checkouts_in_window: 1 });
    expect(update.filters).toEqual([
      ["id", USER],
      ["tip_checkouts_in_window", 0],
      ["last_tip_checkout_at:is", null],
    ]);
  });

  it("refuses at the limit without writing", async () => {
    const { client, calls } = createSupabaseStub(() => ({
      data: { last_tip_checkout_at: new Date(now.getTime() - 60_000).toISOString(), tip_checkouts_in_window: 5 },
      error: null,
    }));
    const result = await claimTipCheckoutSlot(client, USER, now);
    expect(result).toMatchObject({ ok: false });
    expect(calls.some((call) => call.op === "update")).toBe(false);
  });

  it("retries when it loses a race, and gives up after three tries", async () => {
    const { client, calls } = createSupabaseStub((call) =>
      call.op === "select"
        ? { data: { last_tip_checkout_at: null, tip_checkouts_in_window: 0 }, error: null }
        : { data: null, error: null },
    );
    await expect(claimTipCheckoutSlot(client, USER, now)).resolves.toEqual({ ok: false, retryAfterSeconds: 5 });
    expect(calls.filter((call) => call.op === "update")).toHaveLength(3);
  });
});

describe("ensureStripeCustomer", () => {
  function stripeWith(create = vi.fn().mockResolvedValue({ id: "cus_new" })) {
    return { stripe: { customers: { create } } as unknown as Stripe, create };
  }

  it("reuses a stored customer", async () => {
    const { stripe, create } = stripeWith();
    const { client } = createSupabaseStub(() => ({ data: { stripe_customer_id: "cus_old" }, error: null }));
    await expect(ensureStripeCustomer(stripe, client, { id: USER, email: "a@b.co" })).resolves.toBe("cus_old");
    expect(create).not.toHaveBeenCalled();
  });

  it("creates one with an idempotency key and saves it only if none is stored", async () => {
    const { stripe, create } = stripeWith();
    const { client, calls } = createSupabaseStub((call) =>
      call.op === "update"
        ? { data: { stripe_customer_id: "cus_new" }, error: null }
        : { data: { stripe_customer_id: null, email: "a@b.co" }, error: null },
    );
    await expect(ensureStripeCustomer(stripe, client, { id: USER, email: "a@b.co" })).resolves.toBe("cus_new");
    expect(create).toHaveBeenCalledWith(
      { email: "a@b.co", metadata: { user_id: USER } },
      { idempotencyKey: `tip-customer:${USER}` },
    );
    expect(calls.find((call) => call.op === "update")!.filters).toContainEqual(["stripe_customer_id:is", null]);
  });

  it("uses the customer another request stored first", async () => {
    const { stripe } = stripeWith();
    let selects = 0;
    const { client } = createSupabaseStub((call) => {
      if (call.op === "update") return { data: null, error: null };
      selects += 1;
      return { data: { stripe_customer_id: selects === 1 ? null : "cus_winner" }, error: null };
    });
    await expect(ensureStripeCustomer(stripe, client, { id: USER, email: "a@b.co" })).resolves.toBe("cus_winner");
  });
});

describe("tipReturnPath", () => {
  it("keeps dashboard paths", () => {
    expect(tipReturnPath("/dashboard")).toBe("/dashboard");
    expect(tipReturnPath("/dashboard/account#tip-jar")).toBe("/dashboard/account#tip-jar");
    expect(tipReturnPath("/dashboard/reports/abc?x=1")).toBe("/dashboard/reports/abc?x=1");
  });

  it("falls back to /dashboard for anything else", () => {
    for (const value of ["https://evil.example/dashboard", "//evil.example", "/login", "/dashboardx", 42, null]) {
      expect(tipReturnPath(value)).toBe("/dashboard");
    }
  });
});

describe("buildTipCheckoutParams", () => {
  const base = {
    userId: USER,
    customerId: "cus_1",
    productId: "prod_tip",
    siteUrl: "https://redports.app/",
    returnPath: "/dashboard/account#tip-jar",
  };

  it("builds a one-off payment session on the Tip product", () => {
    const params = buildTipCheckoutParams({ ...base, tip: { amount: 1000, currency: "gbp", interval: "one_off" } });
    expect(params).toMatchObject({
      mode: "payment",
      customer: "cus_1",
      client_reference_id: USER,
      metadata: { kind: "tip", interval: "one_off", user_id: USER },
      line_items: [{ quantity: 1, price_data: { currency: "gbp", unit_amount: 1000, product: "prod_tip" } }],
      success_url: "https://redports.app/tip/thanks?session_id={CHECKOUT_SESSION_ID}",
      cancel_url: "https://redports.app/dashboard/account?tip=cancelled#tip-jar",
      payment_intent_data: { metadata: { kind: "tip" }, statement_descriptor_suffix: "TIP" },
    });
    expect(params.line_items![0].price_data!.recurring).toBeUndefined();
    expect(params.subscription_data).toBeUndefined();
  });

  it("builds a monthly subscription session with tip metadata on the subscription", () => {
    const params = buildTipCheckoutParams({ ...base, tip: { amount: 500, currency: "aud", interval: "monthly" } });
    expect(params).toMatchObject({
      mode: "subscription",
      line_items: [{ price_data: { currency: "aud", unit_amount: 500, recurring: { interval: "month" } } }],
      subscription_data: { metadata: { kind: "tip", interval: "monthly", user_id: USER } },
    });
    expect(params.payment_intent_data).toBeUndefined();
  });
});

describe("loadTipSummary", () => {
  it("treats any tip or an active monthly tip as having tipped", async () => {
    const { client } = createSupabaseStub((call) =>
      call.table === "tips"
        ? { data: [], error: null }
        : {
            data: [
              { stripe_subscription_id: "sub_old", amount: 500, currency: "eur", status: "canceled" },
              { stripe_subscription_id: "sub_1", amount: 500, currency: "eur", status: "active" },
            ],
            error: null,
          },
    );
    const summary = await loadTipSummary(client, USER);
    expect(summary.hasTipped).toBe(true);
    expect(summary.activeMonthly?.stripe_subscription_id).toBe("sub_1");
    expect(summary.lastTipCurrency).toBe("eur");
  });

  it("is false with no tips and only ended monthly tips", async () => {
    const { client } = createSupabaseStub((call) =>
      call.table === "tips" ? { data: [], error: null } : { data: [{ status: "canceled" }], error: null },
    );
    expect((await loadTipSummary(client, USER)).hasTipped).toBe(false);
  });
});
