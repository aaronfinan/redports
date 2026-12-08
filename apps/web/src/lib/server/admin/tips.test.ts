import { describe, expect, it } from "vitest";
import { totalsByMonthAndCurrency } from "./tips";

describe("totalsByMonthAndCurrency", () => {
  it("groups by UTC month and currency, newest first, never mixing currencies", () => {
    const rows = totalsByMonthAndCurrency([
      { amount: 500, currency: "gbp", paid_at: "2026-11-03T10:00:00Z" },
      { amount: 1000, currency: "gbp", paid_at: "2026-11-20T10:00:00Z" },
      { amount: 500, currency: "usd", paid_at: "2026-11-21T10:00:00Z" },
      { amount: 2500, currency: "aud", paid_at: "2026-12-01T00:00:00Z" },
    ]);
    expect(rows.map(({ month, currency, count, amount }) => ({ month, currency, count, amount }))).toEqual([
      { month: "2026-12", currency: "AUD", count: 1, amount: 2500 },
      { month: "2026-11", currency: "GBP", count: 2, amount: 1500 },
      { month: "2026-11", currency: "USD", count: 1, amount: 500 },
    ]);
    expect(rows[1].label).toContain("15");
  });
});
