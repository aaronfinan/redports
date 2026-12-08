/**
 * Browser side of the live endpoint: one request per report, a small
 * concurrency limiter (at most 3 Red61 fetches at once from a page), and a
 * plain outcome type the pages turn into UI states.
 */

import { saveSnapshot } from '$lib/client/history';
import type { LiveErrorBody, LiveReport } from '$lib/live-report';

export type LiveOutcome =
	| { kind: 'ok'; report: LiveReport }
	| { kind: 'paused' }
	| { kind: 'credentials'; message: string }
	| { kind: 'rate_limited'; retryAfter: number }
	| { kind: 'not_found' }
	| { kind: 'signed_out' }
	| { kind: 'offline' }
	| { kind: 'error'; message: string };

export const LIVE_CONCURRENCY = 3;

const GENERIC_ERROR = "Couldn't reach Red61 just now. Try again in a minute.";

export async function fetchLive(reportId: string, fetchImpl: typeof fetch = fetch): Promise<LiveOutcome> {
	let response: Response;
	try {
		response = await fetchImpl(`/api/reports/${encodeURIComponent(reportId)}/live`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: '{}',
			cache: 'no-store',
			credentials: 'same-origin'
		});
	} catch {
		return { kind: 'offline' };
	}

	const body = (await response.json().catch(() => null)) as (LiveReport & LiveErrorBody) | null;

	if (response.ok && body && typeof body.totalSoldCount === 'number') {
		return { kind: 'ok', report: body };
	}
	if (response.status === 401) return { kind: 'signed_out' };
	if (response.status === 404) return { kind: 'not_found' };
	if (response.status === 409 && body?.paused) return { kind: 'paused' };
	if (response.status === 409 && body?.credentialsInvalid) {
		return { kind: 'credentials', message: body.error };
	}
	if (response.status === 429) {
		const header = Number(response.headers.get('retry-after'));
		const retryAfter = Number.isFinite(header) && header > 0 ? header : (body?.retryAfter ?? 20);
		return { kind: 'rate_limited', retryAfter };
	}
	return { kind: 'error', message: body?.error || GENERIC_ERROR };
}

/** Runs async jobs with at most `limit` in flight. */
export function createLimiter(limit: number) {
	let active = 0;
	const queue: Array<() => void> = [];

	const next = () => {
		if (active >= limit) return;
		const start = queue.shift();
		if (start) start();
	};

	return function run<T>(job: () => Promise<T>): Promise<T> {
		return new Promise<T>((resolve, reject) => {
			queue.push(() => {
				active += 1;
				job()
					.then(resolve, reject)
					.finally(() => {
						active -= 1;
						next();
					});
			});
			next();
		});
	};
}

/**
 * A rate-limited answer means the report was fetched moments ago (another
 * tab, the list page, the bot). A local copy from the last minute counts
 * as current then.
 */
export function isFreshEnough(fetchedAt: string | undefined, now: Date = new Date(), withinSeconds = 60): boolean {
	if (!fetchedAt) return false;
	return now.getTime() - new Date(fetchedAt).getTime() <= withinSeconds * 1000;
}

/**
 * Fetches a report live and, on success, saves it to this device's history
 * in full, so opening the report next renders it at once. A failed save
 * (private mode, storage full) never hides the live figures.
 */
export async function fetchAndSave(
	userId: string,
	reportId: string,
	timeZone: string | null | undefined,
	fetchImpl: typeof fetch = fetch
): Promise<LiveOutcome> {
	const outcome = await fetchLive(reportId, fetchImpl);
	if (outcome.kind === 'ok') {
		await saveSnapshot(userId, reportId, outcome.report, timeZone).catch(() => undefined);
	}
	return outcome;
}
