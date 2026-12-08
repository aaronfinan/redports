import { describe, expect, it } from "vitest";
import {
  buildBroadcastPushPayload,
  buildReportPushPayload,
  buildTestPushPayload,
  dailyFingerprint,
  fingerprintsMatch,
  formatPushMoney,
  isPushSendMessage,
  MAX_PUSH_PAYLOAD_BYTES,
  toMinorUnits,
  type ReportPushInput,
} from "../src/push/index.js";

const base: ReportPushInput = {
  kind: "daily",
  siteUrl: "https://redports.app",
  userId: "user-1",
  reportId: "report-1",
  reportName: "Show Name",
  totals: { totalSoldCount: 1284, totalGrossProfit: 18420.5 },
  currency: { code: "GBP", symbol: "£" },
  fetchedAt: "2026-12-08T06:00:00.000Z",
  timeZone: "Europe/London",
  settings: { showSold: true, showGross: true },
};

describe("buildReportPushPayload", () => {
  it.each([
    [true, true, "Show Name", "1,284 sold · £18,420.50 gross"],
    [true, false, "Show Name", "1,284 sold"],
    [false, true, "Show Name", "£18,420.50 gross"],
    [false, false, "Redports", "Your daily update for Show Name is ready"],
  ])("sold %s, gross %s", (showSold, showGross, title, body) => {
    const payload = buildReportPushPayload({ ...base, settings: { showSold, showGross } });
    expect(payload.notification.title).toBe(title);
    expect(payload.notification.body).toBe(body);
  });

  it("always carries the totals in app_data, even when hidden from the notification", () => {
    const payload = buildReportPushPayload({ ...base, settings: { showSold: false, showGross: false } });
    expect(payload.app_data).toEqual({
      v: 1,
      kind: "daily",
      userId: "user-1",
      reportId: "report-1",
      totalSoldCount: 1284,
      totalGrossProfit: 18420.5,
      fetchedAt: base.fetchedAt,
      currencyCode: "GBP",
      timeZone: "Europe/London",
    });
    expect(JSON.stringify(payload.notification)).not.toMatch(/1,?284|18,?420/);
  });

  it("uses the Declarative Web Push shape with an absolute same-site link", () => {
    const payload = buildReportPushPayload(base);
    expect(payload.web_push).toBe(8030);
    expect(payload.notification.navigate).toBe("https://redports.app/dashboard/reports/report-1");
    expect(payload.notification.tag).toBe("report-1");
  });

  it("words report-added pushes", () => {
    const added = buildReportPushPayload({ ...base, kind: "report_added", settings: { showSold: true, showGross: false } });
    expect(added.notification.body).toBe("Show Name connected · 1,284 sold");
    const hidden = buildReportPushPayload({ ...base, kind: "report_added", settings: { showSold: false, showGross: false } });
    expect(hidden.notification.body).toBe("Show Name is connected to Redports");
  });

  it("stays under the size limit with long names", () => {
    const payload = buildReportPushPayload({ ...base, reportName: "x".repeat(5000) });
    expect(payload.notification.title.length).toBeLessThanOrEqual(80);
    expect(new TextEncoder().encode(JSON.stringify(payload)).byteLength).toBeLessThan(MAX_PUSH_PAYLOAD_BYTES);
  });

  it("formats money", () => {
    expect(formatPushMoney(18420.5, "£")).toBe("£18,420.50");
    expect(formatPushMoney(-3, "$")).toBe("-$3.00");
    expect(formatPushMoney(Number.NaN, "€")).toBe("€0.00");
  });
});

describe("test and broadcast payloads", () => {
  it("test push carries no figures", () => {
    const payload = buildTestPushPayload({ siteUrl: "https://redports.app", userId: "u" });
    expect(payload.app_data).toEqual({ v: 1, kind: "test", userId: "u" });
    expect(payload.notification.navigate).toBe("https://redports.app/dashboard/account#notifications");
  });

  it("broadcast body is flattened and capped", () => {
    const payload = buildBroadcastPushPayload({
      siteUrl: "https://redports.app",
      userId: "u",
      broadcastId: "b",
      title: "News",
      message: `line one\n\nline two ${"y".repeat(400)}`,
    });
    expect(payload.notification.body.startsWith("line one line two")).toBe(true);
    expect(payload.notification.body.length).toBeLessThanOrEqual(300);
    expect(payload.notification.tag).toBe("broadcast-b");
  });
});

describe("dailyFingerprint", () => {
  const key = "test-fingerprint-key-0123456789";

  it("is versioned, stable and keyed", async () => {
    const totals = { totalSoldCount: 10, totalGrossProfit: 100.1 };
    const fp = await dailyFingerprint(key, "r1", totals);
    expect(fp).toMatch(/^v1:[0-9a-f]{64}$/);
    expect(await dailyFingerprint(key, "r1", totals)).toBe(fp);
    expect(await dailyFingerprint(`${key}-other`, "r1", totals)).not.toBe(fp);
    expect(await dailyFingerprint(key, "r2", totals)).not.toBe(fp);
    expect(await dailyFingerprint(key, "r1", { ...totals, totalSoldCount: 11 })).not.toBe(fp);
    expect(await dailyFingerprint(key, "r1", { ...totals, totalGrossProfit: 100.11 })).not.toBe(fp);
  });

  it("uses integer minor units, so float noise doesn't change it", async () => {
    expect(toMinorUnits(0.1 + 0.2)).toBe(30);
    expect(await dailyFingerprint(key, "r", { totalSoldCount: 1, totalGrossProfit: 0.1 + 0.2 })).toBe(
      await dailyFingerprint(key, "r", { totalSoldCount: 1, totalGrossProfit: 0.3 }),
    );
  });

  it("treats another version or a missing value as changed", async () => {
    const fp = await dailyFingerprint(key, "r", { totalSoldCount: 1, totalGrossProfit: 1 });
    expect(fingerprintsMatch(fp, fp)).toBe(true);
    expect(fingerprintsMatch(null, fp)).toBe(false);
    expect(fingerprintsMatch(fp.replace("v1:", "v0:"), fp)).toBe(false);
  });

  it("refuses a missing key", async () => {
    await expect(dailyFingerprint("", "r", { totalSoldCount: 1, totalGrossProfit: 1 })).rejects.toThrow();
  });
});

describe("isPushSendMessage", () => {
  it("accepts the two message kinds and nothing else", () => {
    expect(isPushSendMessage({ kind: "test", userId: "u" })).toBe(true);
    expect(isPushSendMessage({ kind: "report_added", userId: "u", reportId: "r", channels: ["push", "telegram"] })).toBe(true);
    expect(isPushSendMessage({ kind: "report_added", userId: "u", reportId: "r", channels: ["email"] })).toBe(false);
    expect(isPushSendMessage({ kind: "daily", userId: "u" })).toBe(false);
    expect(isPushSendMessage(null)).toBe(false);
  });
});
