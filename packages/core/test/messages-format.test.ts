import { describe, expect, it } from "vitest";
import {
  formatAccountStatus,
  formatDetailedReport,
  formatMainMenu,
  HELP_TEXT,
  formatReportAddedMessage,
  formatDailyUpdateMessage,
  formatReportsList,
  formatSummaryReport,
  needsQuickReplyFollowUp,
  splitMessage,
  MESSAGE_LIMITS,
} from "../src/messages/format.js";
import type { PerformanceRow } from "../src/types.js";

const USD = { code: "USD", symbol: "$" };

function makeRow(overrides: Partial<PerformanceRow> = {}): PerformanceRow {
  return {
    eventTitle: "The Big Show",
    date: "2026-07-01",
    sessionTitle: "Evening",
    status: "On Sale",
    soldCount: 10,
    grossProfit: 100,
    fullPriceTickets: 8,
    concessionTickets: 2,
    comps: 0,
    ...overrides,
  };
}

describe("splitMessage", () => {
  it("returns a single chunk when under the limit", () => {
    expect(splitMessage("hello", 100)).toEqual(["hello"]);
  });

  it("splits on line boundaries without exceeding maxLength", () => {
    const text = Array.from({ length: 10 }, (_, i) => `line ${i}`).join("\n");
    const chunks = splitMessage(text, 20);
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(20);
    expect(chunks.join("\n")).toBe(text);
  });

  it("hard-splits a single line longer than maxLength", () => {
    const longLine = "a".repeat(50);
    const chunks = splitMessage(longLine, 20);
    expect(chunks.every((c) => c.length <= 20)).toBe(true);
    expect(chunks.join("")).toBe(longLine);
  });
});

describe("formatSummaryReport", () => {
  it("groups performances by event and appends totals", () => {
    const rows = [makeRow(), makeRow({ date: "2026-07-02", soldCount: 5, grossProfit: 50 })];
    const messages = formatSummaryReport("My Report", rows, { totalSoldCount: 15, totalGrossProfit: 150 }, USD);

    expect(messages).toHaveLength(1);
    const text = messages[0]!;
    expect(text).toContain("My Report - Sales Summary");
    expect(text).toContain("The Big Show:");
    expect(text).toContain("**Jul 1** Evening - **10** sold");
    expect(text).toContain("**Jul 2** Evening - **5** sold");
    expect(text).toContain("Total Sold: **15**");
    expect(text).toContain("Gross Profit: **USD $150.00**");
    expect(text.length).toBeLessThanOrEqual(MESSAGE_LIMITS.REGULAR_MAX);
  });

  it("formats Red61 24-hour dates and bolds the date and sold count", () => {
    const rows = [makeRow({ date: "03/07/2026, 14:30:45", sessionTitle: "Evening", soldCount: 142 })];
    const [text] = formatSummaryReport(
      "My Report",
      rows,
      { totalSoldCount: 142, totalGrossProfit: 150 },
      USD,
    );
    expect(text).toContain("**Jul 3, 2:30 PM** Evening - **142** sold");
    expect(text).not.toContain("**Evening**");
  });

  it("splits into multiple messages when content exceeds maxLength", () => {
    const rows = Array.from({ length: 20 }, (_, i) =>
      makeRow({ eventTitle: `Event ${i}`, date: `2026-07-${(i % 28) + 1}` }),
    );
    const messages = formatSummaryReport(
      "Big Report",
      rows,
      { totalSoldCount: 200, totalGrossProfit: 2000 },
      USD,
      120,
    );
    expect(messages.length).toBeGreaterThan(1);
    for (const message of messages) expect(message.length).toBeLessThanOrEqual(120);
  });

  it("uses the today's sessions heading when scope is today", () => {
    const [text] = formatSummaryReport(
      "My Report",
      [makeRow()],
      { totalSoldCount: 10, totalGrossProfit: 100 },
      USD,
      MESSAGE_LIMITS.REGULAR_MAX,
      "today",
    );
    expect(text).toContain("My Report - Today's Sessions");
    expect(text).not.toContain("Sales Summary");
  });
});

describe("formatDetailedReport", () => {
  it("includes per-performance ticket breakdown", () => {
    const rows = [makeRow()];
    const messages = formatDetailedReport(
      "My Report",
      rows,
      { totalSoldCount: 10, totalGrossProfit: 100 },
      USD,
    );
    expect(messages[0]).toContain("**Jul 1** Evening [On Sale]");
    expect(messages[0]).toContain("Full: 8 | Concession: 2 | Comps: 0");
    expect(messages[0]).toContain("Sold: **10** | Profit: USD $100.00");
    expect(messages[0]).toContain("Total Profit: **USD $100.00**");
  });

  it("uses the today's sessions heading when scope is today", () => {
    const [text] = formatDetailedReport(
      "My Report",
      [makeRow()],
      { totalSoldCount: 10, totalGrossProfit: 100 },
      USD,
      MESSAGE_LIMITS.REGULAR_MAX,
      "today",
    );
    expect(text).toContain("My Report - Today's Sessions");
    expect(text).not.toContain("Detailed Report");
  });
});

describe("formatReportsList", () => {
  it("shows an empty state when there are no reports", () => {
    expect(formatReportsList([])[0]).toMatch(/don't have any reports/);
  });

  it("lists reports with cadence label", () => {
    const [message] = formatReportsList([
      { name: "Main Venue", numEvents: 2, numVenues: 1, dailyUpdates: true },
    ]);
    expect(message).toContain("Main Venue - 2 events, 1 venues | Daily updates");
  });
});

describe("formatReportAddedMessage", () => {
  it("includes report name, sold count, and gross profit", () => {
    const message = formatReportAddedMessage(
      "Summer Season",
      { totalSoldCount: 42, totalGrossProfit: 1250.5 },
      USD,
    );
    expect(message).toContain('Report "Summer Season" added successfully!');
    expect(message).toContain("Total Sold: **42**");
    expect(message).toContain("Gross Profit: **USD $1250.50**");
  });

  it("hides figures the account chose not to show", () => {
    const message = formatReportAddedMessage(
      "Summer Season",
      { totalSoldCount: 42, totalGrossProfit: 1250.5 },
      USD,
      { showSold: false, showGross: false },
    );
    expect(message).toBe('✅ Report "Summer Season" added successfully!');
  });
});

describe("formatDailyUpdateMessage", () => {
  const totals = { totalSoldCount: 42, totalGrossProfit: 1250.5 };

  it("shows both figures by default", () => {
    const message = formatDailyUpdateMessage("Fringe", totals, USD);
    expect(message).toContain("Total Sold: **42**");
    expect(message).toContain("Gross Profit: **USD $1250.50**");
  });

  it("respects notify_show_sold / notify_show_gross", () => {
    const soldOnly = formatDailyUpdateMessage("Fringe", totals, USD, { showSold: true, showGross: false });
    expect(soldOnly).toContain("Total Sold: **42**");
    expect(soldOnly).not.toContain("1250");
    const none = formatDailyUpdateMessage("Fringe", totals, USD, { showSold: false, showGross: false });
    expect(none).not.toMatch(/42|1250/);
    expect(none).toContain("Your daily update is ready");
  });
});

describe("needsQuickReplyFollowUp", () => {
  it("is false for one short message", () => {
    expect(needsQuickReplyFollowUp(["short"])).toBe(false);
  });

  it("is true for multiple messages", () => {
    expect(needsQuickReplyFollowUp(["a", "b"])).toBe(true);
  });

  it("is true when the single message exceeds the read-more threshold", () => {
    expect(needsQuickReplyFollowUp(["x".repeat(MESSAGE_LIMITS.READ_MORE_THRESHOLD + 1)])).toBe(true);
  });
});

describe("formatMainMenu and formatAccountStatus", () => {
  it("shows the report count against the fair-use cap", () => {
    expect(formatMainMenu({ reportCount: 3, maxReports: 10 })).toBe("Main Menu\n\nReports: 3 of 10");
  });

  it("mentions paused reports and the tip jar without any plan wording", () => {
    const text = formatAccountStatus({ reportCount: 4, pausedReportCount: 1, maxReports: 10 });
    expect(text).toContain("Redports is free.");
    expect(text).toContain("Reports: 4 of 10 (1 paused)");
    expect(text).toContain("tip");
    expect(text).not.toMatch(/plan|subscription/i);
    expect(HELP_TEXT).not.toMatch(/plan|billing/i);
  });

  it("leaves out the tip jar when tips are off", () => {
    const text = formatAccountStatus({ reportCount: 4, pausedReportCount: 1, maxReports: 10 }, { tips: false });
    expect(text).toContain("Reports: 4 of 10 (1 paused)");
    expect(text).not.toMatch(/tip/i);
  });
});
