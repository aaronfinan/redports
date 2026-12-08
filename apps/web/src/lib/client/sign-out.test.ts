import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import { closeHistory, getLatestSnapshot, saveSnapshot } from './history';
import { beforeSignOut, defaultRemoveHistory } from './sign-out';

const report = {
	fetchedAt: '2026-12-08T12:00:00.000Z',
	totalSoldCount: 1,
	totalGrossProfit: 1,
	eventCount: 1,
	venueCount: 1,
	currency: { code: 'GBP', symbol: '£' },
	performances: []
};

beforeEach(async () => {
	await closeHistory();
	globalThis.indexedDB = new IDBFactory();
	globalThis.IDBKeyRange = IDBKeyRange;
});

describe('sign-out', () => {
	it('defaults to keeping history in the installed app and removing it in a tab', () => {
		expect(defaultRemoveHistory(true)).toBe(false);
		expect(defaultRemoveHistory(false)).toBe(true);
	});

	it("removes only the signed-out account's history when asked", async () => {
		await saveSnapshot('u1', 'r1', report, 'UTC');
		await saveSnapshot('u2', 'r2', report, 'UTC');
		await beforeSignOut({ userId: 'u1', removeHistory: true });
		expect(await getLatestSnapshot('u1', 'r1')).toBeNull();
		expect(await getLatestSnapshot('u2', 'r2')).not.toBeNull();
	});

	it('keeps history when not asked', async () => {
		await saveSnapshot('u1', 'r1', report, 'UTC');
		await beforeSignOut({ userId: 'u1', removeHistory: false });
		expect(await getLatestSnapshot('u1', 'r1')).not.toBeNull();
	});
});
