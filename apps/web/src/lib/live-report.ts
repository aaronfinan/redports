/**
 * The live report shape shared by the server endpoint, the browser and the
 * service worker. Pure helpers only: no DOM, no server imports.
 */

export interface LivePerformance {
	eventTitle: string;
	date: string;
	sessionTitle: string;
	status: string;
	soldCount: number;
	grossProfit: number;
	fullPriceTickets?: number;
	concessionTickets?: number;
	comps?: number;
}

export interface LiveCurrency {
	code: string;
	symbol: string;
}

/** Body of a successful `POST /api/reports/[id]/live`. */
export interface LiveReport {
	fetchedAt: string;
	totalSoldCount: number;
	totalGrossProfit: number;
	eventCount: number;
	venueCount: number;
	currency: LiveCurrency;
	performances: LivePerformance[];
}

/** Body of a failed live request. Exactly one flag is set, or none for a plain error. */
export interface LiveErrorBody {
	error: string;
	paused?: boolean;
	credentialsInvalid?: boolean;
	rateLimited?: boolean;
	retryAfter?: number;
}

/** A report's date (YYYY-MM-DD) in a time zone; falls back to UTC for an unknown zone. */
export function localDateIn(timeZone: string | null | undefined, at: Date | string = new Date()): string {
	const date = typeof at === 'string' ? new Date(at) : at;
	const format = (zone: string) =>
		new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
			date
		);
	try {
		return format(timeZone || 'UTC');
	} catch {
		return format('UTC');
	}
}

/** "just now", "5 min ago", "3 h ago", "2 days ago". */
export function formatAge(fetchedAt: string, now: Date = new Date()): string {
	const seconds = Math.max(0, Math.round((now.getTime() - new Date(fetchedAt).getTime()) / 1000));
	if (seconds < 60) return 'just now';
	const minutes = Math.floor(seconds / 60);
	if (minutes < 60) return `${minutes} min ago`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `${hours} h ago`;
	const days = Math.floor(hours / 24);
	return days === 1 ? '1 day ago' : `${days} days ago`;
}

export function formatMoney(amount: number, symbol: string): string {
	const fixed = amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
	return amount < 0 ? `-${symbol}${fixed.slice(1)}` : `${symbol}${fixed}`;
}

/** A signed change: "+12", "-3", "0". */
export function formatSignedCount(delta: number): string {
	if (delta > 0) return `+${delta.toLocaleString()}`;
	return delta.toLocaleString();
}

export function formatSignedMoney(delta: number, symbol: string): string {
	if (delta > 0) return `+${formatMoney(delta, symbol)}`;
	return formatMoney(delta, symbol);
}

const SESSION_DMY = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[,\s]+(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?)?$/;
const SESSION_ISO =
	/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?)?(?:Z|[+-]\d{2}:?\d{2})?$/;

/**
 * A Red61 session date in the reader's own style: "Thu 10 Dec, 19:30" in
 * the UK, "Thu, Dec 10, 7:30 PM" in the US. Red61 gives the venue's local
 * clock time, so it is shown as is (no time zone shift). Returns null for a
 * string it doesn't recognise, so callers can fall back.
 */
export function formatSessionDate(raw: string, locale?: string): string | null {
	const text = raw.trim();
	let parts: [number, number, number, number | null, number | null] | null = null;
	const dmy = text.match(SESSION_DMY);
	if (dmy) parts = [+dmy[3], +dmy[2], +dmy[1], dmy[4] != null ? +dmy[4] : null, dmy[5] != null ? +dmy[5] : null];
	const iso = parts ? null : text.match(SESSION_ISO);
	if (iso) parts = [+iso[1], +iso[2], +iso[3], iso[4] != null ? +iso[4] : null, iso[5] != null ? +iso[5] : null];
	if (!parts) return null;

	const [year, month, day, hour, minute] = parts;
	if (month < 1 || month > 12 || day < 1 || day > 31) return null;
	if (hour != null && (hour > 23 || (minute ?? 0) > 59)) return null;
	const at = new Date(Date.UTC(year, month - 1, day, hour ?? 12, minute ?? 0));
	if (at.getUTCDate() !== day) return null; // 31/02 and friends

	try {
		const date = new Intl.DateTimeFormat(locale, {
			weekday: 'short',
			day: 'numeric',
			month: 'short',
			timeZone: 'UTC'
		}).format(at);
		if (hour == null) return date;
		const time = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(at);
		return `${date}, ${time}`;
	} catch {
		return null;
	}
}
