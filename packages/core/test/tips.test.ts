import { describe, expect, it } from "vitest";
import { BILLING_CURRENCIES } from "../src/pricing.js";
import {
  DEFAULT_TIP_PRESET_INDEX,
  TIP_AMOUNTS,
  defaultTipAmount,
  formatMoneyMinorUnits,
  formatTipAmount,
  formatTipRange,
  isActiveMonthlyTipStatus,
  isTipCurrency,
  isTipInterval,
  parseTipAmount,
  sumByCurrency,
  tipButtonLabel,
  validateTipRequest,
} from "../src/tips.js";

describe("tip amounts table", () => {
  it("matches the agreed presets and ranges exactly", () => {
    expect(TIP_AMOUNTS).toEqual({
      gbp: { symbol: "£", presets: [500, 1000, 1500], min: 300, max: 50_000 },
      eur: { symbol: "€", presets: [500, 1000, 1500], min: 300, max: 50_000 },
      usd: { symbol: "$", presets: [500, 1000, 2000], min: 300, max: 50_000 },
      aud: { symbol: "A$", presets: [500, 1500, 2500], min: 500, max: 75_000 },
      nzd: { symbol: "NZ$", presets: [500, 1500, 2500], min: 500, max: 75_000 },
      cad: { symbol: "C$", presets: [500, 1000, 2000], min: 300, max: 50_000 },
    });
  });

  it("covers every supported currency, with presets inside the range", () => {
    for (const currency of BILLING_CURRENCIES) {
      const config = TIP_AMOUNTS[currency];
      expect(config).toBeDefined();
      for (const preset of config.presets) {
        expect(Number.isInteger(preset)).toBe(true);
        expect(preset).toBeGreaterThanOrEqual(config.min);
        expect(preset).toBeLessThanOrEqual(config.max);
      }
      expect([...config.presets]).toEqual([...config.presets].sort((a, b) => a - b));
    }
  });

  it("defaults to the middle preset", () => {
    expect(DEFAULT_TIP_PRESET_INDEX).toBe(1);
    expect(defaultTipAmount("gbp")).toBe(1000);
    expect(defaultTipAmount("aud")).toBe(1500);
  });
});

describe("formatting", () => {
  it("formats whole and decimal amounts with the table's symbol", () => {
    expect(formatTipAmount(1000, "gbp")).toBe("£10");
    expect(formatTipAmount(1050, "gbp")).toBe("£10.50");
    expect(formatTipAmount(1505, "eur")).toBe("€15.05");
    expect(formatTipAmount(2000, "usd")).toBe("$20");
    expect(formatTipAmount(1500, "aud")).toBe("A$15");
    expect(formatTipAmount(2500, "nzd")).toBe("NZ$25");
    expect(formatTipAmount(500, "cad")).toBe("C$5");
  });

  it("formats ranges", () => {
    expect(formatTipRange("gbp")).toBe("£3 and £500");
    expect(formatTipRange("aud")).toBe("A$5 and A$750");
  });

  it("labels the primary button by interval", () => {
    expect(tipButtonLabel(1000, "gbp", "one_off")).toBe("Tip £10");
    expect(tipButtonLabel(1000, "gbp", "monthly")).toBe("Tip £10 a month");
  });

  it("formats admin money with two decimals", () => {
    expect(formatMoneyMinorUnits(1250, "gbp")).toBe("£12.50");
    expect(formatMoneyMinorUnits(500, "USD")).toBe("US$5.00");
  });
});

describe("parseTipAmount", () => {
  it.each([
    ["10", 1000],
    ["10.5", 1050],
    ["10.50", 1050],
    ["10,50", 1050],
    ["10.", 1000],
    [" 12 ", 1200],
    ["£12", 1200],
    ["A$15.25", 1525],
    ["0.99", 99],
    [10, 1000],
    [12.5, 1250],
  ])("parses %j as %i minor units", (input, expected) => {
    expect(parseTipAmount(input)).toBe(expected);
  });

  it.each([
    ["-5"],
    [-5],
    ["10.555"],
    ["1e3"],
    [1e21],
    ["1,000.00"],
    ["ten"],
    [""],
    ["."],
    [".5"],
    ["10 000"],
    [Number.NaN],
    [Number.POSITIVE_INFINITY],
    [null],
    [undefined],
    [{}],
    ["0x10"],
    ["12345678"],
  ])("rejects %j", (input) => {
    expect(parseTipAmount(input)).toBeNull();
  });
});

describe("validateTipRequest", () => {
  it("accepts a preset and returns integer minor units", () => {
    expect(validateTipRequest({ amount: "10", currency: "gbp", interval: "one_off" })).toEqual({
      ok: true,
      tip: { amount: 1000, currency: "gbp", interval: "one_off" },
    });
  });

  it("accepts monthly, upper-case currency and a decimal Other amount", () => {
    expect(validateTipRequest({ amount: "7.25", currency: "EUR", interval: "monthly" })).toEqual({
      ok: true,
      tip: { amount: 725, currency: "eur", interval: "monthly" },
    });
  });

  it("defaults the interval to one-off", () => {
    const result = validateTipRequest({ amount: "5", currency: "usd", interval: undefined });
    expect(result.ok && result.tip.interval).toBe("one_off");
  });

  it("rejects an unsupported currency", () => {
    expect(validateTipRequest({ amount: "10", currency: "jpy", interval: "one_off" }).ok).toBe(false);
    expect(validateTipRequest({ amount: "10", currency: 5, interval: "one_off" }).ok).toBe(false);
  });

  it("rejects an unknown interval", () => {
    expect(validateTipRequest({ amount: "10", currency: "gbp", interval: "yearly" }).ok).toBe(false);
  });

  it("enforces the minimum and maximum per currency", () => {
    expect(validateTipRequest({ amount: "2.99", currency: "gbp", interval: "one_off" }).ok).toBe(false);
    expect(validateTipRequest({ amount: "3", currency: "gbp", interval: "one_off" }).ok).toBe(true);
    expect(validateTipRequest({ amount: "500", currency: "gbp", interval: "one_off" }).ok).toBe(true);
    expect(validateTipRequest({ amount: "500.01", currency: "gbp", interval: "one_off" }).ok).toBe(false);
    expect(validateTipRequest({ amount: "4", currency: "aud", interval: "one_off" }).ok).toBe(false);
    expect(validateTipRequest({ amount: "750", currency: "nzd", interval: "monthly" }).ok).toBe(true);
    expect(validateTipRequest({ amount: "751", currency: "nzd", interval: "monthly" }).ok).toBe(false);
  });

  it("explains the range when out of bounds", () => {
    const result = validateTipRequest({ amount: "1", currency: "cad", interval: "one_off" });
    expect(result).toEqual({ ok: false, error: "Enter an amount between C$3 and C$500." });
  });

  it("rejects negative, malformed and over-precise amounts", () => {
    for (const amount of ["-10", "10.001", "abc", "", null, "1e2"]) {
      expect(validateTipRequest({ amount, currency: "gbp", interval: "one_off" }).ok).toBe(false);
    }
  });
});

describe("helpers", () => {
  it("guards currency and interval values", () => {
    expect(isTipCurrency("gbp")).toBe(true);
    expect(isTipCurrency("GBP")).toBe(false);
    expect(isTipInterval("monthly")).toBe(true);
    expect(isTipInterval("month")).toBe(false);
  });

  it("sums per currency without mixing", () => {
    expect(
      sumByCurrency([
        { currency: "gbp", amount: 500 },
        { currency: "usd", amount: 1000 },
        { currency: "GBP", amount: 1500 },
      ]),
    ).toEqual([
      { currency: "GBP", amount: 2000 },
      { currency: "USD", amount: 1000 },
    ]);
  });

  it("treats active, trialing and past-due monthly tips as active", () => {
    expect(isActiveMonthlyTipStatus("active")).toBe(true);
    expect(isActiveMonthlyTipStatus("past_due")).toBe(true);
    expect(isActiveMonthlyTipStatus("canceled")).toBe(false);
    expect(isActiveMonthlyTipStatus(null)).toBe(false);
  });
});
