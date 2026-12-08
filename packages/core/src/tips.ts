/**
 * Tip jar amounts and validation. Redports is free; tips are voluntary,
 * one-off or monthly, through Stripe Checkout.
 *
 * Every amount here is in integer minor units (pence, cents). Edit the
 * table below to change presets or limits: the web app, the API and the
 * tests all read from it.
 */
import { isBillingCurrency, type BillingCurrency } from "./pricing.js";

export type TipCurrency = BillingCurrency;

export type TipInterval = "one_off" | "monthly";

export const TIP_INTERVALS: readonly TipInterval[] = ["one_off", "monthly"];

export interface TipCurrencyConfig {
  /** Shown before the amount, e.g. "£" or "A$". */
  symbol: string;
  /** Preset buttons, smallest first, in minor units. */
  presets: readonly [number, number, number];
  /** Lowest "Other" amount, in minor units. */
  min: number;
  /** Highest "Other" amount, in minor units. */
  max: number;
}

export const TIP_AMOUNTS: Readonly<Record<TipCurrency, TipCurrencyConfig>> = {
  gbp: { symbol: "£", presets: [500, 1000, 1500], min: 300, max: 50_000 },
  eur: { symbol: "€", presets: [500, 1000, 1500], min: 300, max: 50_000 },
  usd: { symbol: "$", presets: [500, 1000, 2000], min: 300, max: 50_000 },
  aud: { symbol: "A$", presets: [500, 1500, 2500], min: 500, max: 75_000 },
  nzd: { symbol: "NZ$", presets: [500, 1500, 2500], min: 500, max: 75_000 },
  cad: { symbol: "C$", presets: [500, 1000, 2000], min: 300, max: 50_000 },
};

/** The preset selected when the tip jar opens (the middle one). */
export const DEFAULT_TIP_PRESET_INDEX = 1;

export function isTipInterval(value: unknown): value is TipInterval {
  return value === "one_off" || value === "monthly";
}

export function isTipCurrency(value: unknown): value is TipCurrency {
  return typeof value === "string" && isBillingCurrency(value);
}

export function tipConfig(currency: TipCurrency): TipCurrencyConfig {
  return TIP_AMOUNTS[currency];
}

export function defaultTipAmount(currency: TipCurrency): number {
  return TIP_AMOUNTS[currency].presets[DEFAULT_TIP_PRESET_INDEX];
}

/** Formats minor units for display: "£10", "£10.50", "A$15". */
export function formatTipAmount(amount: number, currency: TipCurrency): string {
  const { symbol } = TIP_AMOUNTS[currency];
  const whole = amount % 100 === 0;
  const major = whole ? String(amount / 100) : (amount / 100).toFixed(2);
  return `${symbol}${major}`;
}

/** "£3 and £500", for "between … " copy. */
export function formatTipRange(currency: TipCurrency): string {
  const { min, max } = TIP_AMOUNTS[currency];
  return `${formatTipAmount(min, currency)} and ${formatTipAmount(max, currency)}`;
}

/** Primary button label: "Tip £10" or "Tip £10 a month". */
export function tipButtonLabel(amount: number, currency: TipCurrency, interval: TipInterval): string {
  const formatted = formatTipAmount(amount, currency);
  return interval === "monthly" ? `Tip ${formatted} a month` : `Tip ${formatted}`;
}

const AMOUNT_PATTERN = /^(\d{1,7})(?:[.,](\d{0,2}))?$/;

/**
 * Parses a typed amount in major units ("10", "10.5", "10,50", "£12") into
 * integer minor units. Returns null for anything else: negative numbers,
 * more than two decimal places, exponents, thousands separators, or junk.
 * A leading currency symbol from the tip jar's own table is allowed.
 */
export function parseTipAmount(input: unknown): number | null {
  let text: string;
  if (typeof input === "number") {
    if (!Number.isFinite(input) || input < 0) return null;
    text = String(input);
  } else if (typeof input === "string") {
    text = input;
  } else {
    return null;
  }

  text = text.trim();
  // Longest symbols first, so "NZ$" isn't read as "$".
  const symbols = Object.values(TIP_AMOUNTS)
    .map((config) => config.symbol)
    .sort((a, b) => b.length - a.length);
  for (const symbol of symbols) {
    if (text.startsWith(symbol)) {
      text = text.slice(symbol.length).trimStart();
      break;
    }
  }

  const match = AMOUNT_PATTERN.exec(text);
  if (!match) return null;
  const whole = Number(match[1]);
  const fraction = match[2] ? Number(match[2].padEnd(2, "0")) : 0;
  return whole * 100 + fraction;
}

export interface ValidTip {
  amount: number;
  currency: TipCurrency;
  interval: TipInterval;
}

export type TipValidationResult = { ok: true; tip: ValidTip } | { ok: false; error: string };

/**
 * Server-side check of a tip request. `amount` is in major units, as typed
 * or as a preset ("10", "12.50"); it comes back in integer minor units.
 */
export function validateTipRequest(input: {
  amount: unknown;
  currency: unknown;
  interval: unknown;
}): TipValidationResult {
  const currency = typeof input.currency === "string" ? input.currency.toLowerCase() : input.currency;
  if (!isTipCurrency(currency)) {
    return { ok: false, error: "Choose a supported currency." };
  }

  const interval = input.interval ?? "one_off";
  if (!isTipInterval(interval)) {
    return { ok: false, error: "Choose One-off or Monthly." };
  }

  const amount = parseTipAmount(input.amount);
  if (amount === null || !Number.isSafeInteger(amount)) {
    return { ok: false, error: "Enter an amount like 10 or 12.50." };
  }

  const { min, max } = TIP_AMOUNTS[currency];
  if (amount < min || amount > max) {
    return { ok: false, error: `Enter an amount between ${formatTipRange(currency)}.` };
  }

  return { ok: true, tip: { amount, currency, interval } };
}

export interface MoneyTotal {
  currency: string;
  amount: number;
}

/** Sums minor-unit amounts per currency (never mixed into one number), sorted by currency. */
export function sumByCurrency(rows: Array<{ currency: string; amount: number }>): MoneyTotal[] {
  const totals = new Map<string, number>();
  for (const row of rows) {
    const currency = row.currency.toUpperCase();
    totals.set(currency, (totals.get(currency) ?? 0) + row.amount);
  }
  return [...totals.entries()]
    .map(([currency, amount]) => ({ currency, amount }))
    .sort((a, b) => a.currency.localeCompare(b.currency));
}

/** Formats minor units with the currency code shown for admin tables: "£12.50", "A$15.00". */
export function formatMoneyMinorUnits(amount: number, currency: string): string {
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: currency.toUpperCase(),
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount / 100);
}

/** Statuses that count as an active monthly tip. */
export const ACTIVE_MONTHLY_TIP_STATUSES: readonly string[] = ["active", "trialing", "past_due"];

export function isActiveMonthlyTipStatus(status: string | null | undefined): boolean {
  return Boolean(status) && ACTIVE_MONTHLY_TIP_STATUSES.includes(status as string);
}
