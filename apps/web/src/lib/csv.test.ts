import { describe, expect, it } from 'vitest';
import { breakdownCsv, csvCell, csvFileName, dailyHistoryCsv, toCsv } from './csv';

describe('csvCell', () => {
	it('neutralises cells a spreadsheet would run as a formula', () => {
		expect(csvCell('=HYPERLINK("http://x")')).toBe(`"'=HYPERLINK(""http://x"")"`);
		expect(csvCell('+1')).toBe("'+1");
		expect(csvCell('-2+3')).toBe("'-2+3");
		expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
		expect(csvCell('\tcmd')).toBe("'\tcmd");
		expect(csvCell('\rcmd')).toBe(`"'\rcmd"`);
	});

	it('quotes commas, quotes and new lines', () => {
		expect(csvCell('Hamlet, Act 1')).toBe('"Hamlet, Act 1"');
		expect(csvCell('The "Play"')).toBe('"The ""Play"""');
		expect(csvCell('Two\nlines')).toBe('"Two\nlines"');
	});

	it('leaves plain text and numbers alone, including negative numbers', () => {
		expect(csvCell('Matinee')).toBe('Matinee');
		expect(csvCell(-12.5)).toBe('-12.5');
		expect(csvCell(0)).toBe('0');
		expect(csvCell(null)).toBe('');
		expect(csvCell(Number.NaN)).toBe('');
	});
});

describe('exports', () => {
	const report = {
		fetchedAt: '2026-12-08T12:00:00.000Z',
		totalSoldCount: 12,
		totalGrossProfit: 120,
		eventCount: 1,
		venueCount: 1,
		currency: { code: 'GBP', symbol: '£' },
		performances: [
			{
				eventTitle: '=cmd|calc',
				date: '2026-12-09 19:30',
				sessionTitle: 'Evening, main house',
				status: 'On sale',
				soldCount: 12,
				grossProfit: 120,
				fullPriceTickets: 10,
				concessionTickets: 2,
				comps: 0
			}
		]
	};

	it('writes the breakdown with a header, rows and a total', () => {
		const lines = breakdownCsv(report).replace('﻿', '').trimEnd().split('\r\n');
		expect(lines[0]).toBe('Event,Date,Session,Status,Sold,Gross (GBP),Full price,Concession,Comps');
		expect(lines[1]).toBe(`'=cmd|calc,2026-12-09 19:30,"Evening, main house",On sale,12,120,10,2,0`);
		expect(lines[2]).toBe('Total,,,,12,120,,,');
	});

	it('writes the daily history', () => {
		const csv = dailyHistoryCsv(
			[
				{
					userId: 'u',
					reportId: 'r',
					localDate: '2026-12-08',
					totalSoldCount: 5,
					totalGrossProfit: 50,
					fetchedAt: '2026-12-08T20:00:00.000Z'
				}
			],
			'GBP'
		);
		expect(csv.startsWith('﻿Date,Sold,Gross (GBP),Reading taken (UTC)\r\n2026-12-08,5,50,')).toBe(true);
	});

	it('uses CRLF and a byte-order mark', () => {
		expect(toCsv([['a'], ['b']])).toBe('﻿a\r\nb\r\n');
	});

	it('makes safe file names', () => {
		expect(csvFileName('Fringe 2026!', 'breakdown', '2026-12-08')).toBe('fringe-2026-breakdown-2026-12-08.csv');
		expect(csvFileName('***', 'daily-history', '2026-12-08')).toBe('report-daily-history-2026-12-08.csv');
	});
});
