import type { CurrencyInfo } from "../types.js";

/**
 * Works out a report's currency from its Red61 hostname. Hostnames that
 * need an explicit currency live in Supabase's `instances` table; the
 * caller looks them up and passes them in as `instanceOverrides`
 * (hostname -> currency), so this function stays pure.
 */
export function detectCurrency(
  url: string,
  instanceOverrides?: Map<string, CurrencyInfo>,
): CurrencyInfo {
  const hostname = safeHostname(url);

  if (hostname && instanceOverrides) {
    for (const [instance, currency] of instanceOverrides) {
      const normalizedInstance = instance.toLowerCase();
      if (hostname === normalizedInstance || hostname.endsWith(`.${normalizedInstance}`)) {
        return currency;
      }
    }
  }

  if (hostname) {
    if (hostname.endsWith(".com.au")) return { code: "AUD", symbol: "$" };
    if (hostname.endsWith(".co.uk")) return { code: "GBP", symbol: "£" };
  }

  return { code: "USD", symbol: "$" };
}

export function formatCurrency(amount: number, currency: CurrencyInfo): string {
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  return `${currency.code} ${currency.symbol}${safeAmount.toFixed(2)}`;
}

function safeHostname(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}
