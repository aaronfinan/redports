import { describe, expect, it } from "vitest";
import { detectCurrency, formatCurrency } from "../src/red61/currency.js";

describe("detectCurrency", () => {
  it("detects AUD for .com.au domains", () => {
    expect(detectCurrency("https://af.reports.red61.com.au/report")).toEqual({
      code: "AUD",
      symbol: "$",
    });
  });

  it("detects GBP for .co.uk domains", () => {
    expect(detectCurrency("https://reports.red61.co.uk/report")).toEqual({
      code: "GBP",
      symbol: "£",
    });
  });

  it("defaults to USD for unknown domains", () => {
    expect(detectCurrency("https://reports.red61.com/report")).toEqual({
      code: "USD",
      symbol: "$",
    });
  });

  it("prefers an instance override over domain heuristics", () => {
    const overrides = new Map([["reports.red61.com", { code: "NZD", symbol: "$" }]]);
    expect(detectCurrency("https://reports.red61.com/report", overrides)).toEqual({
      code: "NZD",
      symbol: "$",
    });
  });

  it("falls back to USD for an unparseable URL", () => {
    expect(detectCurrency("not-a-url")).toEqual({ code: "USD", symbol: "$" });
  });
});

describe("formatCurrency", () => {
  it("formats with code and symbol prefix", () => {
    expect(formatCurrency(1234.5, { code: "AUD", symbol: "$" })).toBe("AUD $1234.50");
  });

  it("treats NaN as zero", () => {
    expect(formatCurrency(NaN, { code: "USD", symbol: "$" })).toBe("USD $0.00");
  });
});
