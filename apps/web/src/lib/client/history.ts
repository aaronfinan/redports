/**
 * On-device sales history, kept in IndexedDB so Redports' servers
 * hold no figures. Shared by the pages and, later, the service worker: it
 * uses only `indexedDB` (no DOM APIs), so it works in either context.
 *
 * One database for every account on the device. Every key starts with the
 * Supabase user ID, so accounts never mix and one account's records can be
 * removed on its own.
 *
 * - `snapshots`: [userId, reportId, fetchedAt] → the full live report.
 *   The latest 30 per report are kept.
 * - `daily`: [userId, reportId, localDate] → the last reading of each day
 *   in the report's time zone. Kept for 3 years.
 *
 * Trimming runs on every write and only touches the report being written.
 */

import { localDateIn, type LiveReport } from '$lib/live-report';

export const HISTORY_DB_NAME = 'redports-history-v1';
const DB_VERSION = 1;
const SNAPSHOTS = 'snapshots';
const DAILY = 'daily';

export const SNAPSHOTS_PER_REPORT = 30;
export const DAILY_HISTORY_YEARS = 3;

export interface StoredSnapshot extends LiveReport {
	userId: string;
	reportId: string;
}

export interface DailyTotal {
	userId: string;
	reportId: string;
	/** YYYY-MM-DD in the report's time zone. */
	localDate: string;
	totalSoldCount: number;
	totalGrossProfit: number;
	fetchedAt: string;
	currencyCode?: string;
}

// Sorts after every string, so [userId, reportId, HIGH] bounds a range.
const HIGH: IDBValidKey = [];

let dbPromise: Promise<IDBDatabase> | null = null;

function factory(): IDBFactory | null {
	return typeof indexedDB === 'undefined' ? null : indexedDB;
}

/** True where this device can keep history at all (not some private modes). */
export function historyAvailable(): boolean {
	return factory() !== null;
}

function openDb(): Promise<IDBDatabase> {
	if (dbPromise) return dbPromise;
	const idb = factory();
	if (!idb) return Promise.reject(new Error('IndexedDB is not available.'));

	dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
		const request = idb.open(HISTORY_DB_NAME, DB_VERSION);
		request.onupgradeneeded = () => {
			const db = request.result;
			if (!db.objectStoreNames.contains(SNAPSHOTS)) {
				db.createObjectStore(SNAPSHOTS, { keyPath: ['userId', 'reportId', 'fetchedAt'] });
			}
			if (!db.objectStoreNames.contains(DAILY)) {
				db.createObjectStore(DAILY, { keyPath: ['userId', 'reportId', 'localDate'] });
			}
		};
		request.onsuccess = () => {
			const db = request.result;
			// Another tab (or the service worker) is upgrading: let it.
			db.onversionchange = () => {
				db.close();
				dbPromise = null;
			};
			db.onclose = () => {
				dbPromise = null;
			};
			resolve(db);
		};
		request.onerror = () => reject(request.error ?? new Error('Could not open history.'));
		request.onblocked = () => reject(new Error('History is busy in another tab.'));
	});
	dbPromise.catch(() => {
		dbPromise = null;
	});
	return dbPromise;
}

/** Closes the connection (tests, and before deleting the database). */
export async function closeHistory(): Promise<void> {
	const pending = dbPromise;
	dbPromise = null;
	if (!pending) return;
	try {
		(await pending).close();
	} catch {
		// Never opened.
	}
}

function done(tx: IDBTransaction): Promise<void> {
	return new Promise((resolve, reject) => {
		tx.oncomplete = () => resolve();
		tx.onerror = () => reject(tx.error ?? new Error('History write failed.'));
		tx.onabort = () => reject(tx.error ?? new Error('History write was aborted.'));
	});
}

function result<T>(request: IDBRequest<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error ?? new Error('History read failed.'));
	});
}

function reportRange(userId: string, reportId: string): IDBKeyRange {
	return IDBKeyRange.bound([userId, reportId], [userId, reportId, HIGH]);
}

function userRange(userId: string): IDBKeyRange {
	return IDBKeyRange.bound([userId], [userId, HIGH]);
}

/** The date `years` years before a YYYY-MM-DD date. */
export function yearsBefore(localDate: string, years: number): string {
	const [year, month, day] = localDate.split('-').map(Number);
	const shifted = new Date(Date.UTC(year - years, month - 1, day));
	return shifted.toISOString().slice(0, 10);
}

/**
 * Saves a live report: the full snapshot, plus the day's total if it is the
 * latest reading of that day. Trims both stores for this report.
 */
export async function saveSnapshot(
	userId: string,
	reportId: string,
	snapshot: LiveReport,
	timeZone: string | null | undefined
): Promise<void> {
	const db = await openDb();
	const tx = db.transaction([SNAPSHOTS, DAILY], 'readwrite');
	const finished = done(tx);
	const snapshots = tx.objectStore(SNAPSHOTS);
	const daily = tx.objectStore(DAILY);

	const stored: StoredSnapshot = { ...snapshot, userId, reportId };
	snapshots.put(stored);

	const localDate = localDateIn(timeZone, snapshot.fetchedAt);
	const existing = await result(daily.get([userId, reportId, localDate]) as IDBRequest<DailyTotal | undefined>);
	if (!existing || existing.fetchedAt <= snapshot.fetchedAt) {
		const day: DailyTotal = {
			userId,
			reportId,
			localDate,
			totalSoldCount: snapshot.totalSoldCount,
			totalGrossProfit: snapshot.totalGrossProfit,
			fetchedAt: snapshot.fetchedAt,
			currencyCode: snapshot.currency.code
		};
		daily.put(day);
	}

	// Keep the newest snapshots: delete the oldest beyond the limit.
	const count = await result(snapshots.count(reportRange(userId, reportId)));
	let excess = count - SNAPSHOTS_PER_REPORT;
	if (excess > 0) {
		await new Promise<void>((resolve, reject) => {
			const cursorRequest = snapshots.openKeyCursor(reportRange(userId, reportId), 'next');
			cursorRequest.onsuccess = () => {
				const cursor = cursorRequest.result;
				if (!cursor || excess <= 0) return resolve();
				snapshots.delete(cursor.primaryKey);
				excess -= 1;
				cursor.continue();
			};
			cursorRequest.onerror = () => reject(cursorRequest.error);
		});
	}

	// Daily totals older than three years before this reading go.
	const cutoff = yearsBefore(localDate, DAILY_HISTORY_YEARS);
	daily.delete(IDBKeyRange.bound([userId, reportId], [userId, reportId, cutoff], false, true));

	await finished;
}

/**
 * Saves one day's totals without a full snapshot: what the service worker
 * gets from a push's `app_data` (the breakdown never travels in a push).
 * Keeps an existing later reading of the same day.
 */
export async function saveDailyTotal(
	userId: string,
	reportId: string,
	reading: { totalSoldCount: number; totalGrossProfit: number; fetchedAt: string; currencyCode?: string },
	timeZone: string | null | undefined
): Promise<void> {
	const db = await openDb();
	const tx = db.transaction(DAILY, 'readwrite');
	const finished = done(tx);
	const daily = tx.objectStore(DAILY);
	const localDate = localDateIn(timeZone, reading.fetchedAt);
	const existing = await result(daily.get([userId, reportId, localDate]) as IDBRequest<DailyTotal | undefined>);
	if (!existing || existing.fetchedAt <= reading.fetchedAt) {
		const day: DailyTotal = {
			userId,
			reportId,
			localDate,
			totalSoldCount: reading.totalSoldCount,
			totalGrossProfit: reading.totalGrossProfit,
			fetchedAt: reading.fetchedAt,
			...(reading.currencyCode ? { currencyCode: reading.currencyCode } : {})
		};
		daily.put(day);
	}
	const cutoff = yearsBefore(localDate, DAILY_HISTORY_YEARS);
	daily.delete(IDBKeyRange.bound([userId, reportId], [userId, reportId, cutoff], false, true));
	await finished;
}

/** The newest snapshot saved on this device for a report, or null. */
export async function getLatestSnapshot(userId: string, reportId: string): Promise<StoredSnapshot | null> {
	const db = await openDb();
	const tx = db.transaction(SNAPSHOTS, 'readonly');
	const request = tx.objectStore(SNAPSHOTS).openCursor(reportRange(userId, reportId), 'prev');
	const cursor = await result(request);
	return (cursor?.value as StoredSnapshot | undefined) ?? null;
}

/** Newest snapshot per report, for the reports list. */
export async function getLatestSnapshots(
	userId: string,
	reportIds: string[]
): Promise<Map<string, StoredSnapshot>> {
	const map = new Map<string, StoredSnapshot>();
	for (const reportId of reportIds) {
		const latest = await getLatestSnapshot(userId, reportId);
		if (latest) map.set(reportId, latest);
	}
	return map;
}

/** Every saved snapshot for a report, oldest first. */
export async function listSnapshots(userId: string, reportId: string): Promise<StoredSnapshot[]> {
	const db = await openDb();
	const tx = db.transaction(SNAPSHOTS, 'readonly');
	return (await result(tx.objectStore(SNAPSHOTS).getAll(reportRange(userId, reportId)))) as StoredSnapshot[];
}

/** Daily totals for a report, oldest first. */
export async function listDailyTotals(userId: string, reportId: string): Promise<DailyTotal[]> {
	const db = await openDb();
	const tx = db.transaction(DAILY, 'readonly');
	return (await result(tx.objectStore(DAILY).getAll(reportRange(userId, reportId)))) as DailyTotal[];
}

/** The latest reading from a day before `localDate`, for "Since yesterday". */
export async function getPreviousDayTotal(
	userId: string,
	reportId: string,
	localDate: string
): Promise<DailyTotal | null> {
	const db = await openDb();
	const tx = db.transaction(DAILY, 'readonly');
	const range = IDBKeyRange.bound([userId, reportId], [userId, reportId, localDate], false, true);
	const cursor = await result(tx.objectStore(DAILY).openCursor(range, 'prev'));
	return (cursor?.value as DailyTotal | undefined) ?? null;
}

/** Removes everything this device holds for one account. */
export async function clearUserHistory(userId: string): Promise<void> {
	const db = await openDb();
	const tx = db.transaction([SNAPSHOTS, DAILY], 'readwrite');
	const finished = done(tx);
	tx.objectStore(SNAPSHOTS).delete(userRange(userId));
	tx.objectStore(DAILY).delete(userRange(userId));
	await finished;
}

/** Removes one report's history (after the report is deleted). */
export async function clearReportHistory(userId: string, reportId: string): Promise<void> {
	const db = await openDb();
	const tx = db.transaction([SNAPSHOTS, DAILY], 'readwrite');
	const finished = done(tx);
	tx.objectStore(SNAPSHOTS).delete(reportRange(userId, reportId));
	tx.objectStore(DAILY).delete(reportRange(userId, reportId));
	await finished;
}

/** Other accounts with history on this device (shared devices). */
export async function listOtherUserIds(userId: string): Promise<string[]> {
	const db = await openDb();
	const tx = db.transaction([SNAPSHOTS, DAILY], 'readonly');
	const found = new Set<string>();
	for (const name of [SNAPSHOTS, DAILY]) {
		const store = tx.objectStore(name);
		await new Promise<void>((resolve, reject) => {
			const request = store.openKeyCursor();
			request.onsuccess = () => {
				const cursor = request.result;
				if (!cursor) return resolve();
				const owner = String((cursor.key as unknown[])[0]);
				if (owner !== userId) found.add(owner);
				// Jump straight past this account's records.
				cursor.continue([owner, HIGH]);
			};
			request.onerror = () => reject(request.error);
		});
	}
	return [...found];
}

/** Removes every account's history except `userId`'s. */
export async function clearOtherUsersHistory(userId: string): Promise<void> {
	for (const other of await listOtherUserIds(userId)) {
		await clearUserHistory(other);
	}
}

/**
 * Asks the browser not to evict history under storage pressure. Call after
 * the app is installed or notifications are turned on. Only pages can ask
 * (not the service worker); returns whether storage is persistent.
 */
export async function requestPersistentStorage(): Promise<boolean> {
	const storage = typeof navigator === 'undefined' ? undefined : navigator.storage;
	if (!storage?.persist) return false;
	try {
		if (storage.persisted && (await storage.persisted())) return true;
		return await storage.persist();
	} catch {
		return false;
	}
}
