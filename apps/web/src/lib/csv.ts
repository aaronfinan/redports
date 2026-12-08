/**
 * CSV export of a report's breakdown and on-device daily history. Text
 * cells that a spreadsheet would read as a formula (=, +, -, @, tab, CR at
 * the start) get a leading apostrophe: performance names come from Red61
 * and are not trusted.
 */

import type { LiveReport } from '$lib/live-report';
import type { DailyTotal } from '$lib/client/history';

const FORMULA_START = /^[=+\-@\t\r]/;

export function csvCell(value: string | number | null | undefined): string {
	if (value === null || value === undefined) return '';
	if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
	let text = value;
	if (FORMULA_START.test(text)) text = `'${text}`;
	if (/[",\r\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
	return text;
}

export function toCsv(rows: Array<Array<string | number | null | undefined>>): string {
	// CRLF and a byte-order mark so Excel opens it as UTF-8 (£, €, accents).
	return `﻿${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

export function breakdownCsv(report: LiveReport): string {
	const rows: Array<Array<string | number>> = [
		['Event', 'Date', 'Session', 'Status', 'Sold', `Gross (${report.currency.code})`, 'Full price', 'Concession', 'Comps']
	];
	for (const row of report.performances) {
		rows.push([
			row.eventTitle,
			row.date,
			row.sessionTitle,
			row.status,
			row.soldCount,
			row.grossProfit,
			row.fullPriceTickets ?? '',
			row.concessionTickets ?? '',
			row.comps ?? ''
		]);
	}
	rows.push(['Total', '', '', '', report.totalSoldCount, report.totalGrossProfit, '', '', '']);
	return toCsv(rows);
}

export function dailyHistoryCsv(days: DailyTotal[], currencyCode: string): string {
	const rows: Array<Array<string | number>> = [['Date', 'Sold', `Gross (${currencyCode})`, 'Reading taken (UTC)']];
	for (const day of days) {
		rows.push([day.localDate, day.totalSoldCount, day.totalGrossProfit, day.fetchedAt]);
	}
	return toCsv(rows);
}

/** "Fringe 2026" → "fringe-2026-breakdown-2026-12-08.csv". */
export function csvFileName(reportName: string, kind: string, localDate: string): string {
	const slug =
		reportName
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-+|-+$/g, '') || 'report';
	return `${slug}-${kind}-${localDate}.csv`;
}
