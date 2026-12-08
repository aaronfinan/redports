import type { CurrencyInfo, PerformanceRow } from "../types.js";
import { formatPerformanceDate } from "../datetime.js";
import { formatCurrency } from "../red61/currency.js";

/** Shared bold marker converted to channel syntax at send time (`*text*` / `<b>text</b>`). */
function bold(value: string | number): string {
  return `**${value}**`;
}

/**
 * Channel-neutral message-size limits shared by every text channel.
 *   - REGULAR_MAX: 4096 chars, the Telegram message limit.
 *   - QUICK_REPLY_MAX: 1024 chars, kept for messages that carry a short
 *     action prompt.
 *   - READ_MORE_THRESHOLD: ~640 chars, past which a long reply gets a
 *     follow-up prompt so the actions stay in view.
 */
export const MESSAGE_LIMITS = {
  REGULAR_MAX: 4096,
  QUICK_REPLY_MAX: 1024,
  READ_MORE_THRESHOLD: 640,
} as const;

export const QUICK_REPLY_PROMPT = "What would you like to do?";

/** Split arbitrary text into <= maxLength chunks, breaking on line boundaries where possible. */
export function splitMessage(text: string, maxLength: number = MESSAGE_LIMITS.REGULAR_MAX): string[] {
  if (text.length <= maxLength) return [text];

  const lines = text.split("\n");
  const chunks: string[] = [];
  let current = "";

  for (const line of lines) {
    const candidate = current ? `${current}\n${line}` : line;
    if (candidate.length <= maxLength) {
      current = candidate;
      continue;
    }
    if (current) chunks.push(current);
    if (line.length > maxLength) {
      for (let i = 0; i < line.length; i += maxLength) {
        chunks.push(line.slice(i, i + maxLength));
      }
      current = "";
    } else {
      current = line;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

/**
 * Pack "blocks" (each an array of lines that should stay together) into
 * messages no longer than maxLength, separated by a blank line. A block that
 * alone exceeds maxLength is split line-by-line rather than dropped.
 */
function packBlocks(blocks: string[][], maxLength: number): string[] {
  const messages: string[] = [];
  let current: string[] = [];

  const flush = () => {
    if (current.length > 0) {
      messages.push(current.join("\n"));
      current = [];
    }
  };

  for (const block of blocks) {
    if (block.length === 0) continue;
    const blockText = block.join("\n");
    const withSeparator = current.length > 0 ? current.join("\n") + "\n\n" + blockText : blockText;

    if (withSeparator.length <= maxLength) {
      if (current.length > 0) current.push("");
      current.push(...block);
      continue;
    }

    if (blockText.length <= maxLength) {
      flush();
      current.push(...block);
      continue;
    }

    // The block itself is too big for one message - split it line by line.
    flush();
    let sub: string[] = [];
    for (const line of block) {
      const candidate = sub.length > 0 ? sub.join("\n") + "\n" + line : line;
      if (candidate.length > maxLength && sub.length > 0) {
        messages.push(sub.join("\n"));
        sub = [line];
      } else {
        sub.push(line);
      }
    }
    current = sub;
  }
  flush();
  return messages;
}

/** True when content couldn't be sent as a single message safely under the quick-reply char limit. */
export function needsQuickReplyFollowUp(messages: string[]): boolean {
  return messages.length > 1 || (messages[0]?.length ?? 0) > MESSAGE_LIMITS.READ_MORE_THRESHOLD;
}

function groupByEvent(performances: PerformanceRow[]): Map<string, PerformanceRow[]> {
  const map = new Map<string, PerformanceRow[]>();
  for (const row of performances) {
    const existing = map.get(row.eventTitle);
    if (existing) existing.push(row);
    else map.set(row.eventTitle, [row]);
  }
  return map;
}

export interface ReportTotals {
  totalSoldCount: number;
  totalGrossProfit: number;
}

export type ReportScope = "all" | "today";

function reportHeading(reportName: string, view: "summary" | "detailed", scope: ReportScope): string {
  if (scope === "today") return `📊 ${reportName} - Today's Sessions`;
  return view === "summary"
    ? `📊 ${reportName} - Sales Summary`
    : `📊 ${reportName} - Detailed Report`;
}

export function formatSummaryReport(
  reportName: string,
  performances: PerformanceRow[],
  totals: ReportTotals,
  currency: CurrencyInfo,
  maxLength: number = MESSAGE_LIMITS.REGULAR_MAX,
  scope: ReportScope = "all",
): string[] {
  const grouped = groupByEvent(performances);
  const blocks: string[][] = [[reportHeading(reportName, "summary", scope)]];

  for (const [eventTitle, rows] of grouped) {
    const lines = [`${eventTitle}:`];
    for (const row of rows) {
      lines.push(
        `${bold(formatPerformanceDate(row.date))} ${row.sessionTitle} - ${bold(row.soldCount)} sold`,
      );
    }
    blocks.push(lines);
  }

  blocks.push([
    `Total Sold: ${bold(totals.totalSoldCount)}`,
    `Gross Profit: ${bold(formatCurrency(totals.totalGrossProfit, currency))}`,
  ]);

  return packBlocks(blocks, maxLength);
}

export function formatDetailedReport(
  reportName: string,
  performances: PerformanceRow[],
  totals: ReportTotals,
  currency: CurrencyInfo,
  maxLength: number = MESSAGE_LIMITS.REGULAR_MAX,
  scope: ReportScope = "all",
): string[] {
  const grouped = groupByEvent(performances);
  const blocks: string[][] = [[reportHeading(reportName, "detailed", scope)]];

  for (const [eventTitle, rows] of grouped) {
    const lines = [eventTitle];
    for (const row of rows) {
      lines.push(`${bold(formatPerformanceDate(row.date))} ${row.sessionTitle} [${row.status}]`);
      lines.push(
        `Full: ${row.fullPriceTickets} | Concession: ${row.concessionTickets} | Comps: ${row.comps}`,
      );
      lines.push(
        `Sold: ${bold(row.soldCount)} | Profit: ${formatCurrency(row.grossProfit, currency)}`,
      );
    }
    blocks.push(lines);
  }

  blocks.push([
    `Total Sold: ${bold(totals.totalSoldCount)}`,
    `Total Profit: ${bold(formatCurrency(totals.totalGrossProfit, currency))}`,
  ]);

  return packBlocks(blocks, maxLength);
}

export interface ReportListItem {
  name: string;
  numEvents: number;
  numVenues: number;
  dailyUpdates: boolean;
}

export function formatReportsList(
  reports: ReportListItem[],
  maxLength: number = MESSAGE_LIMITS.REGULAR_MAX,
): string[] {
  if (reports.length === 0) {
    return ["You don't have any reports yet. Add one from your dashboard at redports.app."];
  }
  const lines = reports.map((report, index) => {
    const cadence = report.dailyUpdates ? "Daily updates" : "On request only";
    return `${index + 1}. ${report.name} - ${report.numEvents} events, ${report.numVenues} venues | ${cadence}`;
  });
  const blocks: string[][] = [["📊 Your Reports:"], lines];
  return packBlocks(blocks, maxLength);
}

export interface ReportUsageSummary {
  reportCount: number;
  pausedReportCount?: number;
  maxReports: number;
}

function usageLine(usage: ReportUsageSummary): string {
  const paused = usage.pausedReportCount ?? 0;
  const pausedNote = paused > 0 ? ` (${paused} paused)` : "";
  return `Reports: ${usage.reportCount} of ${usage.maxReports}${pausedNote}`;
}

export function formatMainMenu(usage: ReportUsageSummary): string {
  return ["Main Menu", "", usageLine(usage)].join("\n");
}

/** `tips: false` leaves out the tip jar line (Stripe isn't set up). */
export function formatAccountStatus(usage: ReportUsageSummary, { tips = true }: { tips?: boolean } = {}): string {
  const lines = ["Redports is free.", "", usageLine(usage)];
  if (tips) lines.push("", "If it saves you time, you can leave a tip from Account on redports.app.");
  return lines.join("\n");
}

/** Which figures a lock-screen-visible message may show (profiles.notify_show_*). */
export interface VisibleFigures {
  showSold: boolean;
  showGross: boolean;
}

const SHOW_ALL: VisibleFigures = { showSold: true, showGross: true };

function figureLines(totals: ReportTotals, currency: CurrencyInfo, visible: VisibleFigures): string[] {
  const lines: string[] = [];
  if (visible.showSold) lines.push(`Total Sold: ${bold(totals.totalSoldCount)}`);
  if (visible.showGross) lines.push(`Gross Profit: ${bold(formatCurrency(totals.totalGrossProfit, currency))}`);
  return lines;
}

export function formatDailyUpdateMessage(
  reportName: string,
  totals: ReportTotals,
  currency: CurrencyInfo,
  visible: VisibleFigures = SHOW_ALL,
): string {
  const lines = figureLines(totals, currency, visible);
  return [
    `📊 ${reportName} - Daily Update`,
    "",
    ...(lines.length > 0 ? lines : ["Your daily update is ready. Open Redports to see the figures."]),
  ].join("\n");
}

export function formatReportAddedMessage(
  reportName: string,
  totals: ReportTotals,
  currency: CurrencyInfo,
  visible: VisibleFigures = SHOW_ALL,
): string {
  const lines = figureLines(totals, currency, visible);
  return [
    `✅ Report "${reportName}" added successfully!`,
    ...(lines.length > 0 ? ["", ...lines] : []),
  ].join("\n");
}

export const HELP_TEXT = [
  "Need help?",
  "",
  'Send "today" to see only today\'s sessions.',
  'Send "reports" to see your saved reports.',
  'Send "status" to see how many reports you have.',
  'Send "menu" any time to come back here.',
  "",
  "Manage reports at redports.app.",
].join("\n");
