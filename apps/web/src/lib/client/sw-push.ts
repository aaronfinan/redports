/**
 * Pure helpers for the service worker's push handlers, kept out
 * of service-worker.ts so they can be tested.
 */

export interface DailyReading {
	userId: string;
	reportId: string;
	totalSoldCount: number;
	totalGrossProfit: number;
	fetchedAt: string;
	currencyCode?: string;
	timeZone?: string;
}

export interface PushDisplay {
	title: string;
	body: string;
	tag?: string;
	/** Same-origin /dashboard URL to open on tap. */
	url: string;
	/** Present when the push carries a report's totals for on-device history. */
	reading: DailyReading | null;
}

const FALLBACK: Omit<PushDisplay, 'url'> = {
	title: 'Redports',
	body: 'You have a new update.',
	reading: null
};

/**
 * Only same-origin URLs under /dashboard can be opened from a notification,
 * whatever the payload says (no open redirect from a crafted push).
 */
export function safeNotificationUrl(raw: unknown, origin: string): string {
	const fallback = new URL('/dashboard', origin).toString();
	if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2048) return fallback;
	try {
		const url = new URL(raw, origin);
		if (url.origin !== origin) return fallback;
		if (url.pathname !== '/dashboard' && !url.pathname.startsWith('/dashboard/')) return fallback;
		return url.toString();
	} catch {
		return fallback;
	}
}

function text(value: unknown, max: number): string | null {
	if (typeof value !== 'string') return null;
	const trimmed = value.trim();
	return trimmed ? trimmed.slice(0, max) : null;
}

function finiteNumber(value: unknown): number | null {
	return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Reads a push payload (`{ web_push: 8030, notification, app_data }`).
 * Anything malformed still yields a notification: iOS revokes
 * subscriptions that receive pushes without showing one.
 */
export function readPushPayload(data: unknown, origin: string): PushDisplay {
	const payload = data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
	const notification =
		payload.notification && typeof payload.notification === 'object'
			? (payload.notification as Record<string, unknown>)
			: {};
	const appData =
		payload.app_data && typeof payload.app_data === 'object' ? (payload.app_data as Record<string, unknown>) : {};

	const title = text(notification.title, 120) ?? FALLBACK.title;
	const body = text(notification.body, 400) ?? FALLBACK.body;
	const tag = text(notification.tag, 100) ?? undefined;
	const url = safeNotificationUrl(notification.navigate, origin);

	let reading: DailyReading | null = null;
	const userId = text(appData.userId, 64);
	const reportId = text(appData.reportId, 64);
	const sold = finiteNumber(appData.totalSoldCount);
	const gross = finiteNumber(appData.totalGrossProfit);
	const fetchedAt = text(appData.fetchedAt, 40);
	if (userId && reportId && sold !== null && gross !== null && fetchedAt && !Number.isNaN(Date.parse(fetchedAt))) {
		reading = {
			userId,
			reportId,
			totalSoldCount: sold,
			totalGrossProfit: gross,
			fetchedAt,
			currencyCode: text(appData.currencyCode, 8) ?? undefined,
			timeZone: text(appData.timeZone, 64) ?? undefined
		};
	}

	return { title, body, tag, url, reading };
}
