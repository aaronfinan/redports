import { describe, expect, it } from 'vitest';
import { formatAge, formatMoney, formatSessionDate, formatSignedCount, localDateIn } from './live-report';

describe('live-report helpers', () => {
	const now = new Date('2026-12-08T12:00:00Z');

	it('formats ages', () => {
		expect(formatAge('2026-12-08T11:59:40Z', now)).toBe('just now');
		expect(formatAge('2026-12-08T11:55:00Z', now)).toBe('5 min ago');
		expect(formatAge('2026-12-08T09:00:00Z', now)).toBe('3 h ago');
		expect(formatAge('2026-12-07T09:00:00Z', now)).toBe('1 day ago');
		expect(formatAge('2026-12-05T09:00:00Z', now)).toBe('3 days ago');
	});

	it('gives the date in the report time zone', () => {
		expect(localDateIn('Australia/Sydney', '2026-12-07T23:30:00Z')).toBe('2026-12-08');
		expect(localDateIn('America/New_York', '2026-12-08T03:00:00Z')).toBe('2026-12-07');
		expect(localDateIn('Not/AZone', '2026-12-08T03:00:00Z')).toBe('2026-12-08');
	});

	it('formats signed values', () => {
		expect(formatSignedCount(12)).toBe('+12');
		expect(formatSignedCount(-3)).toBe('-3');
		expect(formatMoney(-5, '£')).toBe('-£5.00');
	});

	it('formats session dates in the reader locale', () => {
		expect(formatSessionDate('10/12/2026, 19:30', 'en-GB')).toBe('Thu 10 Dec, 19:30');
		expect(formatSessionDate('2026-12-10 19:30', 'en-GB')).toBe('Thu 10 Dec, 19:30');
		expect(formatSessionDate('2026-12-10T19:30:00Z', 'en-US')).toBe('Thu, Dec 10, 7:30 PM');
		expect(formatSessionDate('10/12/2026', 'en-GB')).toBe('Thu 10 Dec');
		expect(formatSessionDate('31/02/2026, 19:30', 'en-GB')).toBeNull();
		expect(formatSessionDate('Tonight', 'en-GB')).toBeNull();
	});
});
