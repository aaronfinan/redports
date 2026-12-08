import { describe, expect, it } from 'vitest';
import { readPushPayload, safeNotificationUrl } from './sw-push';

const ORIGIN = 'https://redports.app';

describe('safeNotificationUrl', () => {
	it('allows same-origin /dashboard paths', () => {
		expect(safeNotificationUrl('https://redports.app/dashboard/reports/r1', ORIGIN)).toBe(
			'https://redports.app/dashboard/reports/r1'
		);
		expect(safeNotificationUrl('/dashboard', ORIGIN)).toBe('https://redports.app/dashboard');
	});

	it('falls back to /dashboard for anything else', () => {
		for (const raw of [
			'https://evil.example/dashboard',
			'//evil.example/dashboard',
			'javascript:alert(1)',
			'/login',
			'/dashboardx',
			'/dashboard/../admin',
			42,
			null
		]) {
			const url = safeNotificationUrl(raw, ORIGIN);
			expect(url.startsWith('https://redports.app/dashboard')).toBe(true);
			expect(url).not.toContain('admin');
		}
	});
});

describe('readPushPayload', () => {
	it('reads the notification and the totals for history', () => {
		const display = readPushPayload(
			{
				web_push: 8030,
				notification: {
					title: 'Show',
					body: '12 sold',
					navigate: 'https://redports.app/dashboard/reports/r1',
					tag: 'r1'
				},
				app_data: {
					v: 1,
					kind: 'daily',
					userId: 'u1',
					reportId: 'r1',
					totalSoldCount: 12,
					totalGrossProfit: 34.5,
					fetchedAt: '2026-12-08T06:00:00.000Z',
					currencyCode: 'GBP',
					timeZone: 'Europe/London'
				}
			},
			ORIGIN
		);
		expect(display).toMatchObject({ title: 'Show', body: '12 sold', tag: 'r1' });
		expect(display.reading).toEqual({
			userId: 'u1',
			reportId: 'r1',
			totalSoldCount: 12,
			totalGrossProfit: 34.5,
			fetchedAt: '2026-12-08T06:00:00.000Z',
			currencyCode: 'GBP',
			timeZone: 'Europe/London'
		});
	});

	it('still shows something for an empty or broken payload', () => {
		const display = readPushPayload(null, ORIGIN);
		expect(display.title).toBe('Redports');
		expect(display.body.length).toBeGreaterThan(0);
		expect(display.url).toBe('https://redports.app/dashboard');
		expect(display.reading).toBeNull();
	});

	it('has no reading for test pushes', () => {
		expect(readPushPayload({ notification: { title: 'Redports' }, app_data: { kind: 'test', userId: 'u' } }, ORIGIN).reading).toBeNull();
	});
});
