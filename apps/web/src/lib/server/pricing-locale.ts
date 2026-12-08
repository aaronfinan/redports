import {
  countryToCurrency,
  isBillingCurrency,
  resolvePricingCurrency,
  PRICING_CURRENCY_COOKIE,
  type BillingCurrency,
} from "@redports/core";

export { resolvePricingCurrency, PRICING_CURRENCY_COOKIE };

/**
 * Currency the tip jar opens in: the currency of the person's last tip,
 * then `preferred` (locals.pricingCurrency: ?currency=, the cookie, then
 * the visitor's country, resolved in hooks.server.ts), then `country`.
 */
export function resolveTipCurrency(options: {
  lastTipCurrency?: string | null;
  preferred?: string | null;
  country?: string | null;
}): BillingCurrency {
  const last = options.lastTipCurrency?.toLowerCase();
  if (last && isBillingCurrency(last)) return last;
  const preferred = options.preferred?.toLowerCase();
  if (preferred && isBillingCurrency(preferred)) return preferred;
  return countryToCurrency(options.country);
}
