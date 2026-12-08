import { describe, expect, it } from "vitest";
import { parseRed61Report, Red61ParseError } from "../src/red61/parse.js";

/**
 * Builds a 24-column data row matching the fixed-position layout:
 * [1] venue_title [3] subvenue_title [5] event_title [7] perf_date
 * [8] perf_title [10] status [13] sold_count [16] sold_value
 * [21] sold_full_count [22] sold_conc_count [23] sold_comp_count
 */
function buildRow(fields: {
  venue?: string;
  subvenue?: string;
  event?: string;
  date?: string;
  session?: string;
  status?: string;
  sold?: number;
  value?: number;
  full?: number;
  conc?: number;
  comp?: number;
}): string {
  const cells = new Array(24).fill("");
  cells[1] = fields.venue ?? "";
  cells[3] = fields.subvenue ?? "";
  cells[5] = fields.event ?? "";
  cells[7] = fields.date ?? "";
  cells[8] = fields.session ?? "";
  cells[10] = fields.status ?? "";
  cells[13] = String(fields.sold ?? 0);
  cells[16] = String(fields.value ?? 0);
  cells[21] = String(fields.full ?? 0);
  cells[22] = String(fields.conc ?? 0);
  cells[23] = String(fields.comp ?? 0);
  return `<tr>${cells.map((c) => `<td>${c}</td>`).join("")}</tr>`;
}

const NAMED_HEADER_ROW = (() => {
  const headers = new Array(24).fill("col");
  headers[1] = "venue_title";
  headers[3] = "subvenue_title";
  headers[5] = "event_title";
  headers[7] = "perf_date";
  headers[8] = "perf_title";
  headers[10] = "status";
  headers[13] = "sold_count";
  headers[16] = "sold_value";
  headers[21] = "sold_full_count";
  headers[22] = "sold_conc_count";
  headers[23] = "sold_comp_count";
  return `<tr>${headers.map((h) => `<th>${h}</th>`).join("")}</tr>`;
})();

const GENERIC_HEADER_ROW = `<tr>${new Array(24).fill("<td>h</td>").join("")}</tr>`;

function wrapDocument(headerRow: string, rows: string[]): string {
  return `<!DOCTYPE html><html><body>
    <table width="100%"><tr><td>layout wrapper - not the data table</td></tr></table>
    <table>${headerRow}${rows.join("")}</table>
  </body></html>`;
}

describe("parseRed61Report", () => {
  it("parses via named headers when the header row has recognizable field names", () => {
    const html = wrapDocument(NAMED_HEADER_ROW, [
      buildRow({
        venue: "Main Hall",
        event: "The Big Show",
        date: "2026-07-01",
        session: "Evening",
        status: "On Sale",
        sold: 120,
        value: 2400.5,
        full: 100,
        conc: 15,
        comp: 5,
      }),
      buildRow({
        venue: "Main Hall",
        subvenue: "Balcony",
        event: "The Big Show",
        date: "2026-07-02",
        session: "Matinee",
        status: "On Sale",
        sold: 30,
        value: 600,
        full: 25,
        conc: 5,
        comp: 0,
      }),
      buildRow({ event: "Total", sold: 150 }),
    ]);

    const result = parseRed61Report(html);

    expect(result.eventCount).toBe(1);
    expect(result.venueCount).toBe(2); // "Main Hall" and "Main Hall::Balcony" are distinct
    expect(result.totalSoldCount).toBe(150);
    expect(result.totalGrossProfit).toBeCloseTo(3000.5);
    expect(result.performances).toHaveLength(2);
    expect(result.performances[0]?.eventTitle).toBe("The Big Show");
    expect(result.uniqueEvents).toEqual(["The Big Show"]);
  });

  it("falls back to fixed column positions when headers are unrecognized", () => {
    const html = wrapDocument(GENERIC_HEADER_ROW, [
      buildRow({ venue: "Venue A", event: "Event A", sold: 10, value: 100 }),
      buildRow({ venue: "Venue B", event: "Event B", sold: 20, value: 200 }),
    ]);

    const result = parseRed61Report(html);

    expect(result.eventCount).toBe(2);
    expect(result.venueCount).toBe(2);
    expect(result.totalSoldCount).toBe(30);
    expect(result.totalGrossProfit).toBeCloseTo(300);
  });

  it("excludes rows whose event title contains 'total'", () => {
    const html = wrapDocument(GENERIC_HEADER_ROW, [
      buildRow({ venue: "Venue A", event: "Event A", sold: 10 }),
      buildRow({ event: "Grand Total", sold: 999 }),
    ]);

    const result = parseRed61Report(html);
    expect(result.totalSoldCount).toBe(10);
    expect(result.eventCount).toBe(1);
  });

  it("throws Red61ParseError when no data table is found", () => {
    const html = "<html><body><p>No tables here</p></body></html>";
    expect(() => parseRed61Report(html)).toThrow(Red61ParseError);
  });
});
