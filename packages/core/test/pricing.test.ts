import { describe, expect, it } from "vitest";
import {
  BILLING_CURRENCIES,
  BILLING_CURRENCY_OPTIONS,
  billingCurrencyLabel,
  countryToCurrency,
  isBillingCurrency,
  resolvePricingCurrency,
} from "../src/pricing.js";

describe("currency detection", () => {
  it("maps countries to currencies", () => {
    expect(countryToCurrency("AU")).toBe("aud");
    expect(countryToCurrency("NZ")).toBe("nzd");
    expect(countryToCurrency("CA")).toBe("cad");
    expect(countryToCurrency("GB")).toBe("gbp");
    expect(countryToCurrency("gb")).toBe("gbp");
    expect(countryToCurrency("DE")).toBe("eur");
    expect(countryToCurrency("FR")).toBe("eur");
    expect(countryToCurrency("US")).toBe("usd");
    expect(countryToCurrency("JP")).toBe("usd");
    expect(countryToCurrency(undefined)).toBe("usd");
  });

  it("validates currency codes", () => {
    expect(isBillingCurrency("aud")).toBe(true);
    expect(isBillingCurrency("jpy")).toBe(false);
    expect(isBillingCurrency("GBP")).toBe(false);
    expect(isBillingCurrency(null)).toBe(false);
  });

  it("resolves currency with query, cookie, then geo priority", () => {
    expect(resolvePricingCurrency("AU", { query: "gbp", cookie: "eur" })).toBe("gbp");
    expect(resolvePricingCurrency("AU", { query: "GBP" })).toBe("gbp");
    expect(resolvePricingCurrency("AU", { cookie: "cad" })).toBe("cad");
    expect(resolvePricingCurrency("NZ", {})).toBe("nzd");
    expect(resolvePricingCurrency("AU", { query: "jpy", cookie: "aud" })).toBe("aud");
  });

  it("offers every supported currency once", () => {
    const values = BILLING_CURRENCY_OPTIONS.map((option) => option.value).sort();
    expect(values).toEqual([...BILLING_CURRENCIES].sort());
    expect(billingCurrencyLabel("nzd")).toBe("NZD");
  });
});
