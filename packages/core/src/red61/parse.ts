import { parse as parseHtml, type HTMLElement, type Node } from "node-html-parser";
import type { PerformanceRow } from "../types.js";

/**
 * Red61 "Full Sales" report parsing.
 *
 * The report is a flat table where every data row has at least 24 <td>
 * cells. The fields we need sit at these positions:
 *
 *   [1] venue_title      [3] subvenue_title   [5] event_title
 *   [7] perf_date        [8] perf_title       [10] status
 *   [13] sold_count      [16] sold_value      [21] sold_full_count
 *   [22] sold_conc_count [23] sold_comp_count
 *
 * Red61's export prints these field names in the header row, so columns are
 * found by name first (so Red61 adding or reordering columns doesn't break
 * anything) and the fixed positions are only a fallback when no header row
 * is recognised. Either path is exercised by the tests in
 * red61-parse.test.ts.
 */

const MIN_COLUMNS = 24;

const FIXED_INDEX: Record<string, number> = {
  venue_title: 1,
  subvenue_title: 3,
  event_title: 5,
  perf_date: 7,
  perf_title: 8,
  status: 10,
  sold_count: 13,
  sold_value: 16,
  sold_full_count: 21,
  sold_conc_count: 22,
  sold_comp_count: 23,
};

const REQUIRED_FIELDS = ["event_title", "sold_count"] as const;

interface ColumnMap {
  [field: string]: number;
}

export interface ParsedReport {
  eventCount: number;
  venueCount: number;
  uniqueEvents: string[];
  uniqueVenues: string[];
  totalSoldCount: number;
  totalGrossProfit: number;
  performances: PerformanceRow[];
}

class Red61ParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "Red61ParseError";
  }
}

export { Red61ParseError };

function isElement(node: Node): node is HTMLElement {
  return "tagName" in node && Boolean((node as HTMLElement).tagName);
}

/** Direct <tr> children of a table, descending through <thead>/<tbody>/<tfoot> one level. */
function getDirectRows(table: HTMLElement): HTMLElement[] {
  const rows: HTMLElement[] = [];
  for (const child of table.childNodes) {
    if (!isElement(child)) continue;
    if (child.tagName === "TR") {
      rows.push(child);
    } else if (["TBODY", "THEAD", "TFOOT"].includes(child.tagName)) {
      for (const grandchild of child.childNodes) {
        if (isElement(grandchild) && grandchild.tagName === "TR") {
          rows.push(grandchild);
        }
      }
    }
  }
  return rows;
}

function getCells(row: HTMLElement): HTMLElement[] {
  return row.childNodes.filter(
    (n): n is HTMLElement => isElement(n) && (n.tagName === "TD" || n.tagName === "TH"),
  );
}

function cellText(cells: HTMLElement[], index: number): string {
  return (cells[index]?.text ?? "").trim();
}

/** Try to build a name -> column-index map from a header row's cell text. */
function resolveColumnsByName(headerCells: HTMLElement[]): ColumnMap | null {
  const map: ColumnMap = {};
  headerCells.forEach((cell, index) => {
    const key = cell.text.trim().toLowerCase();
    if (key) map[key] = index;
  });
  const hasAllRequired = REQUIRED_FIELDS.every((field) => field in map);
  return hasAllRequired ? map : null;
}

/**
 * Find the table holding the report data among all tables in the document
 * (Red61 exports often wrap the data table in layout tables). A table
 * qualifies if it has at least one row with >= MIN_COLUMNS cells.
 */
function findDataTable(root: HTMLElement): { table: HTMLElement; rows: HTMLElement[] } {
  const tables = root.querySelectorAll("table");
  for (const table of tables) {
    const rows = getDirectRows(table);
    if (rows.length >= 2 && rows.some((row) => getCells(row).length >= MIN_COLUMNS)) {
      return { table, rows };
    }
  }
  throw new Red61ParseError(
    "Could not find a report data table (no table with a header row + data rows was found).",
  );
}

function buildColumnResolver(rows: HTMLElement[]): {
  columns: ColumnMap;
  dataRows: HTMLElement[];
} {
  const headerCells = getCells(rows[0]!);
  const byName = resolveColumnsByName(headerCells);
  if (byName) {
    return { columns: byName, dataRows: rows.slice(1) };
  }
  // Fall back to the fixed positions, still skipping row 0 as the header.
  return { columns: { ...FIXED_INDEX }, dataRows: rows.slice(1) };
}

function getField(cells: HTMLElement[], columns: ColumnMap, field: string): string {
  const index = columns[field];
  if (index === undefined) return "";
  return cellText(cells, index);
}

/**
 * Parse the full Red61 report HTML into events/venues counts, total sold
 * count, and per-performance rows, in a single pass over the table.
 */
export function parseRed61Report(html: string): ParsedReport {
  const root = parseHtml(html);
  const { rows } = findDataTable(root);
  if (rows.length < 2) {
    throw new Red61ParseError("Report table has no data rows.");
  }

  const { columns, dataRows } = buildColumnResolver(rows);

  const uniqueVenues = new Set<string>();
  const uniqueEvents = new Set<string>();
  const performances: PerformanceRow[] = [];
  let totalSoldCount = 0;
  let totalGrossProfit = 0;

  for (const row of dataRows) {
    const cells = getCells(row);
    if (cells.length < MIN_COLUMNS) continue;

    const eventTitle = getField(cells, columns, "event_title");
    if (!eventTitle || eventTitle.toLowerCase().includes("total")) continue;

    const venueTitle = getField(cells, columns, "venue_title");
    const subvenueTitle = getField(cells, columns, "subvenue_title");
    if (venueTitle) {
      const venueKey = subvenueTitle ? `${venueTitle}::${subvenueTitle}` : venueTitle;
      uniqueVenues.add(venueKey);
    }
    uniqueEvents.add(eventTitle);

    const soldCount = parseInt(getField(cells, columns, "sold_count"), 10) || 0;
    const grossProfit = parseFloat(getField(cells, columns, "sold_value")) || 0;
    const fullPriceTickets = parseInt(getField(cells, columns, "sold_full_count"), 10) || 0;
    const concessionTickets = parseInt(getField(cells, columns, "sold_conc_count"), 10) || 0;
    const comps = parseInt(getField(cells, columns, "sold_comp_count"), 10) || 0;

    totalSoldCount += soldCount;
    totalGrossProfit += grossProfit;

    performances.push({
      eventTitle,
      date: getField(cells, columns, "perf_date"),
      sessionTitle: getField(cells, columns, "perf_title"),
      status: getField(cells, columns, "status"),
      soldCount,
      grossProfit,
      fullPriceTickets,
      concessionTickets,
      comps,
    });
  }

  return {
    eventCount: uniqueEvents.size,
    venueCount: uniqueVenues.size,
    uniqueEvents: Array.from(uniqueEvents),
    uniqueVenues: Array.from(uniqueVenues),
    totalSoldCount,
    totalGrossProfit,
    performances,
  };
}
