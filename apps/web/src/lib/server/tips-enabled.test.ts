import { describe, expect, it } from "vitest";
import { stripeTipsConfigured, tipsEnabled } from "./tips-enabled";

const FULL = { STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_x", STRIPE_TIP_PRODUCT_ID: "prod_x" };

describe("tips enabled", () => {
  it("is on only when all three Stripe values are set", () => {
    expect(stripeTipsConfigured(FULL)).toBe(true);
    expect(stripeTipsConfigured({ ...FULL, STRIPE_SECRET_KEY: "" })).toBe(false);
    expect(stripeTipsConfigured({ ...FULL, STRIPE_WEBHOOK_SECRET: undefined })).toBe(false);
    expect(stripeTipsConfigured({ ...FULL, STRIPE_TIP_PRODUCT_ID: "" })).toBe(false);
    expect(stripeTipsConfigured(undefined)).toBe(false);
  });

  it("reads the platform env", () => {
    expect(tipsEnabled({ env: FULL } as unknown as App.Platform)).toBe(true);
    expect(tipsEnabled({ env: {} } as unknown as App.Platform)).toBe(false);
    expect(tipsEnabled(undefined)).toBe(false);
  });
});
