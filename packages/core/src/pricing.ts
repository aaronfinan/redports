/**
 * Currency detection for the tip jar. Redports is free; these helpers only
 * pick which currency to show tip amounts in.
 */
export type BillingCurrency = "usd" | "aud" | "nzd" | "cad" | "gbp" | "eur";

export const BILLING_CURRENCIES: BillingCurrency[] = [
  "usd",
  "aud",
  "nzd",
  "cad",
  "gbp",
  "eur",
];

export const PRICING_CURRENCY_COOKIE = "pricing_currency";

export const BILLING_CURRENCY_OPTIONS: { value: BillingCurrency; label: string }[] = [
  { value: "gbp", label: "GBP — British Pound" },
  { value: "eur", label: "EUR — Euro" },
  { value: "usd", label: "USD — US Dollar" },
  { value: "aud", label: "AUD — Australian Dollar" },
  { value: "nzd", label: "NZD — New Zealand Dollar" },
  { value: "cad", label: "CAD — Canadian Dollar" },
];

/** ISO 3166-1 alpha-2 countries that use EUR. */
const EUR_COUNTRIES = new Set([
  "AT",
  "BE",
  "CY",
  "DE",
  "EE",
  "ES",
  "FI",
  "FR",
  "GR",
  "HR",
  "IE",
  "IT",
  "LT",
  "LU",
  "LV",
  "MT",
  "NL",
  "PT",
  "SI",
  "SK",
]);

const COUNTRY_TO_CURRENCY: Record<string, BillingCurrency> = {
  AU: "aud",
  NZ: "nzd",
  CA: "cad",
  GB: "gbp",
};

export function isBillingCurrency(value: string | null | undefined): value is BillingCurrency {
  return (
    value === "usd" ||
    value === "aud" ||
    value === "nzd" ||
    value === "cad" ||
    value === "gbp" ||
    value === "eur"
  );
}

export function countryToCurrency(country: string | undefined | null): BillingCurrency {
  if (!country) return "usd";
  const normalized = country.toUpperCase();
  const mapped = COUNTRY_TO_CURRENCY[normalized];
  if (mapped) return mapped;
  if (EUR_COUNTRIES.has(normalized)) return "eur";
  return "usd";
}

/** Query parameter, then cookie, then the visitor's country. */
export function resolvePricingCurrency(
  country: string | undefined | null,
  options?: {
    query?: string | null;
    cookie?: string | null;
  },
): BillingCurrency {
  const query = options?.query?.toLowerCase();
  if (query && isBillingCurrency(query)) return query;
  const cookie = options?.cookie?.toLowerCase();
  if (cookie && isBillingCurrency(cookie)) return cookie;
  return countryToCurrency(country);
}

export function billingCurrencyLabel(currency: BillingCurrency): string {
  return currency.toUpperCase();
}
