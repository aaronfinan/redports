import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LiveReport } from '$lib/live-report';
import {
	clearOtherUsersHistory,
	clearReportHistory,
	clearUserHistory,
	closeHistory,
	getLatestSnapshot,
	getPreviousDayTotal,
	listDailyTotals,
	listOtherUserIds,
	listSnapshots,
	saveSnapshot,
	SNAPSHOTS_PER_REPORT,
	yearsBefore
} from './history';

function snapshot(fetchedAt: string, sold = 10, gross = 100): LiveReport {
	return {
		fetchedAt,
		totalSoldCount: sold,
		totalGrossProfit: gross,
		eventCount: 1,
		venueCount: 1,
		currency: { code: 'GBP', symbol: '£' },
		performances: [
			{ eventTitle: 'Show', date: '2026-12-08', sessionTitle: '', status: '', soldCount: sold, grossProfit: gross }
		]
	};
}

beforeEach(async () => {
	await closeHistory();
	globalThis.indexedDB = new IDBFactory();
	globalThis.IDBKeyRange = IDBKeyRange;
});

afterEach(async () => {
	await closeHistory();
});

describe('history', () => {
	it('returns the newest snapshot for a report', async () => {
		await saveSnapshot('u1', 'r1', snapshot('2026-12-08T09:00:00.000Z', 5), 'UTC');
		await saveSnapshot('u1', 'r1', snapshot('2026-12-08T10:00:00.000Z', 7), 'UTC');
		await saveSnapshot('u1', 'r2', snapshot('2026-12-08T11:00:00.000Z', 99), 'UTC');

		const latest = await getLatestSnapshot('u1', 'r1');
		expect(latest?.totalSoldCount).toBe(7);
		expect(latest?.performances).toHaveLength(1);
		expect(await getLatestSnapshot('u2', 'r1')).toBeNull();
	});

	it('keeps only the latest 30 snapshots per report', async () => {
		for (let i = 0; i < SNAPSHOTS_PER_REPORT + 5; i += 1) {
			const at = new Date(Date.UTC(2026, 11, 8, 0, i)).toISOString();
			await saveSnapshot('u1', 'r1', snapshot(at, i), 'UTC');
		}
		await saveSnapshot('u1', 'r2', snapshot('2026-12-08T00:00:00.000Z'), 'UTC');

		const kept = await listSnapshots('u1', 'r1');
		expect(kept).toHaveLength(SNAPSHOTS_PER_REPORT);
		expect(kept[0]?.totalSoldCount).toBe(5);
		expect(kept.at(-1)?.totalSoldCount).toBe(SNAPSHOTS_PER_REPORT + 4);
		expect(await listSnapshots('u1', 'r2')).toHaveLength(1);
	});

	it('keeps the last reading of each day in the report time zone', async () => {
		// 23:30 UTC on 7 Dec is already 8 Dec in Sydney.
		await saveSnapshot('u1', 'r1', snapshot('2026-12-07T10:00:00.000Z', 1), 'Australia/Sydney');
		await saveSnapshot('u1', 'r1', snapshot('2026-12-07T23:30:00.000Z', 2), 'Australia/Sydney');
		await saveSnapshot('u1', 'r1', snapshot('2026-12-08T05:00:00.000Z', 3), 'Australia/Sydney');

		const days = await listDailyTotals('u1', 'r1');
		expect(days.map((day) => [day.localDate, day.totalSoldCount])).toEqual([
			['2026-12-07', 1],
			['2026-12-08', 3]
		]);
	});

	it('does not let an older reading replace a newer one for the same day', async () => {
		await saveSnapshot('u1', 'r1', snapshot('2026-12-08T12:00:00.000Z', 20), 'UTC');
		await saveSnapshot('u1', 'r1', snapshot('2026-12-08T08:00:00.000Z', 10), 'UTC');
		const [day] = await listDailyTotals('u1', 'r1');
		expect(day?.totalSoldCount).toBe(20);
	});

	it('drops daily totals older than three years', async () => {
		await saveSnapshot('u1', 'r1', snapshot('2023-12-01T12:00:00.000Z', 1), 'UTC');
		await saveSnapshot('u1', 'r1', snapshot('2023-12-09T12:00:00.000Z', 2), 'UTC');
		await saveSnapshot('u1', 'r1', snapshot('2026-12-08T12:00:00.000Z', 3), 'UTC');
		const days = await listDailyTotals('u1', 'r1');
		expect(days.map((day) => day.localDate)).toEqual(['2023-12-09', '2026-12-08']);
	});

	it('finds the latest reading from before today', async () => {
		await saveSnapshot('u1', 'r1', snapshot('2026-12-05T12:00:00.000Z', 4), 'UTC');
		await saveSnapshot('u1', 'r1', snapshot('2026-12-07T12:00:00.000Z', 6), 'UTC');
		await saveSnapshot('u1', 'r1', snapshot('2026-12-08T12:00:00.000Z', 9), 'UTC');
		expect((await getPreviousDayTotal('u1', 'r1', '2026-12-08'))?.totalSoldCount).toBe(6);
		expect(await getPreviousDayTotal('u1', 'r1', '2026-12-05')).toBeNull();
	});

	it('separates accounts and clears one without touching the other', async () => {
		await saveSnapshot('u1', 'r1', snapshot('2026-12-08T12:00:00.000Z'), 'UTC');
		await saveSnapshot('u2', 'r9', snapshot('2026-12-08T12:00:00.000Z'), 'UTC');
		await saveSnapshot('u3', 'r8', snapshot('2026-12-08T12:00:00.000Z'), 'UTC');

		expect((await listOtherUserIds('u1')).sort()).toEqual(['u2', 'u3']);

		await clearUserHistory('u2');
		expect(await getLatestSnapshot('u2', 'r9')).toBeNull();
		expect(await listDailyTotals('u2', 'r9')).toEqual([]);
		expect(await getLatestSnapshot('u1', 'r1')).not.toBeNull();

		await clearOtherUsersHistory('u1');
		expect(await listOtherUserIds('u1')).toEqual([]);
		expect(await getLatestSnapshot('u1', 'r1')).not.toBeNull();
	});

	it('clears one report', async () => {
		await saveSnapshot('u1', 'r1', snapshot('2026-12-08T12:00:00.000Z'), 'UTC');
		await saveSnapshot('u1', 'r2', snapshot('2026-12-08T12:00:00.000Z'), 'UTC');
		await clearReportHistory('u1', 'r1');
		expect(await getLatestSnapshot('u1', 'r1')).toBeNull();
		expect(await getLatestSnapshot('u1', 'r2')).not.toBeNull();
	});

	it('shifts dates by whole years', () => {
		expect(yearsBefore('2026-12-08', 3)).toBe('2023-12-08');
		expect(yearsBefore('2028-02-29', 3)).toBe('2025-03-01');
	});
});
