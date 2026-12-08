import { describe, expect, it, vi } from 'vitest';
import { createLimiter, fetchLive, isFreshEnough } from './live';

function respond(status: number, body: unknown, headers: Record<string, string> = {}) {
	return vi.fn(async () => new Response(JSON.stringify(body), { status, headers })) as unknown as typeof fetch;
}

describe('fetchLive', () => {
	it('posts an empty JSON body to the live endpoint', async () => {
		const fetchImpl = respond(200, { totalSoldCount: 1, totalGrossProfit: 2, performances: [] });
		const outcome = await fetchLive('abc', fetchImpl);
		expect(outcome.kind).toBe('ok');
		const [url, init] = vi.mocked(fetchImpl).mock.calls[0] as [string, RequestInit];
		expect(url).toBe('/api/reports/abc/live');
		expect(init.method).toBe('POST');
		expect(init.body).toBe('{}');
		expect((init.headers as Record<string, string>)['content-type']).toBe('application/json');
	});

	it('maps each failure to a state', async () => {
		expect(await fetchLive('a', respond(409, { paused: true, error: 'x' }))).toEqual({ kind: 'paused' });
		expect(await fetchLive('a', respond(409, { credentialsInvalid: true, error: 'Re-enter it' }))).toEqual({
			kind: 'credentials',
			message: 'Re-enter it'
		});
		expect(await fetchLive('a', respond(429, { rateLimited: true, retryAfter: 9 }, { 'retry-after': '7' }))).toEqual({
			kind: 'rate_limited',
			retryAfter: 7
		});
		expect(await fetchLive('a', respond(401, { error: 'x' }))).toEqual({ kind: 'signed_out' });
		expect(await fetchLive('a', respond(404, { error: 'x' }))).toEqual({ kind: 'not_found' });
		expect(await fetchLive('a', respond(502, { error: 'Red61 down' }))).toEqual({ kind: 'error', message: 'Red61 down' });
		const offline = vi.fn(async () => {
			throw new TypeError('Failed to fetch');
		}) as unknown as typeof fetch;
		expect(await fetchLive('a', offline)).toEqual({ kind: 'offline' });
	});
});

describe('createLimiter', () => {
	it('runs at most N jobs at once', async () => {
		const run = createLimiter(3);
		let active = 0;
		let peak = 0;
		const job = () =>
			run(async () => {
				active += 1;
				peak = Math.max(peak, active);
				await new Promise((resolve) => setTimeout(resolve, 5));
				active -= 1;
			});
		await Promise.all(Array.from({ length: 8 }, job));
		expect(peak).toBe(3);
	});

	it('keeps going after a job fails', async () => {
		const run = createLimiter(1);
		await expect(run(async () => Promise.reject(new Error('x')))).rejects.toThrow('x');
		expect(await run(async () => 5)).toBe(5);
	});
});

describe('isFreshEnough', () => {
	it('treats a copy from the last minute as current', () => {
		const now = new Date('2026-12-08T12:00:00Z');
		expect(isFreshEnough('2026-12-08T11:59:30Z', now)).toBe(true);
		expect(isFreshEnough('2026-12-08T11:58:00Z', now)).toBe(false);
		expect(isFreshEnough(undefined, now)).toBe(false);
	});
});
