/**
 * Push payloads. One JSON object serves both the service worker's `push`
 * handler and Safari's Declarative Web Push (`"web_push": 8030`):
 *
 * - `notification` is what is shown. It respects the account's
 *   notify_show_sold / notify_show_gross settings, because it appears on
 *   lock screens (and is all Declarative Web Push ever shows).
 * - `app_data` is read only by the service worker, to save the day's totals
 *   in on-device history. The whole payload is encrypted to the device, so
 *   it always carries the totals, whatever is shown.
 *
 * The per-performance breakdown never goes in: push services cap payloads
 * at 4 KB.
 */

import { utf8 } from "./bytes.js";

/** Plaintext cap. Encryption adds 103 bytes; push services accept 4096. */
export const MAX_PUSH_PAYLOAD_BYTES = 3072;
const MAX_NAME_LENGTH = 80;
const MAX_BROADCAST_BODY = 300;

export type PushKind = "daily" | "report_added" | "test" | "broadcast";

export interface PushAppData {
  v: 1;
  kind: PushKind;
  userId: string;
  reportId?: string;
  totalSoldCount?: number;
  totalGrossProfit?: number;
  fetchedAt?: string;
  currencyCode?: string;
  /** The report's time zone, so the device files the reading under the right day. */
  timeZone?: string;
}

export interface PushNotificationContent {
  title: string;
  body: string;
  /** Absolute URL opened on tap (required by Declarative Web Push). */
  navigate: string;
  tag?: string;
  lang: "en";
  dir: "ltr";
}

export interface PushPayload {
  web_push: 8030;
  notification: PushNotificationContent;
  app_data: PushAppData;
}

export interface NotificationContentSettings {
  showSold: boolean;
  showGross: boolean;
}

export interface PushTotals {
  totalSoldCount: number;
  totalGrossProfit: number;
}

export interface ReportPushInput {
  kind: "daily" | "report_added";
  siteUrl: string;
  userId: string;
  reportId: string;
  reportName: string;
  totals: PushTotals;
  currency: { code: string; symbol: string };
  fetchedAt: string;
  timeZone?: string | null;
  settings: NotificationContentSettings;
}

/** "1,284" */
export function formatPushCount(value: number): string {
  return Math.round(value).toLocaleString("en-US");
}

/** "£18,420.50" */
export function formatPushMoney(amount: number, symbol: string): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const fixed = Math.abs(safe).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${safe < 0 ? "-" : ""}${symbol}${fixed}`;
}

function shortName(name: string): string {
  const trimmed = name.replace(/\s+/g, " ").trim() || "Your report";
  return trimmed.length > MAX_NAME_LENGTH ? `${trimmed.slice(0, MAX_NAME_LENGTH - 1)}…` : trimmed;
}

function siteLink(siteUrl: string, path: string): string {
  return new URL(path, siteUrl).toString();
}

/** The figures part of a line, honouring the account's settings, or null when both are hidden. */
export function visibleFigures(
  totals: PushTotals,
  currencySymbol: string,
  settings: NotificationContentSettings,
): string | null {
  const parts: string[] = [];
  if (settings.showSold) parts.push(`${formatPushCount(totals.totalSoldCount)} sold`);
  if (settings.showGross) parts.push(`${formatPushMoney(totals.totalGrossProfit, currencySymbol)} gross`);
  return parts.length > 0 ? parts.join(" · ") : null;
}

/** Title and body for a report's push. */
export function reportNotificationText(
  input: Pick<ReportPushInput, "kind" | "reportName" | "totals" | "currency" | "settings">,
): { title: string; body: string } {
  const name = shortName(input.reportName);
  const figures = visibleFigures(input.totals, input.currency.symbol, input.settings);
  if (input.kind === "report_added") {
    return figures
      ? { title: "Report connected", body: `${name} connected · ${figures}` }
      : { title: "Report connected", body: `${name} is connected to Redports` };
  }
  return figures ? { title: name, body: figures } : { title: "Redports", body: `Your daily update for ${name} is ready` };
}

function finish(payload: PushPayload): PushPayload {
  if (utf8(JSON.stringify(payload)).byteLength > MAX_PUSH_PAYLOAD_BYTES) {
    throw new Error("Push payload is over the size limit.");
  }
  return payload;
}

export function buildReportPushPayload(input: ReportPushInput): PushPayload {
  const { title, body } = reportNotificationText(input);
  return finish({
    web_push: 8030,
    notification: {
      title,
      body,
      navigate: siteLink(input.siteUrl, `/dashboard/reports/${encodeURIComponent(input.reportId)}`),
      tag: input.reportId,
      lang: "en",
      dir: "ltr",
    },
    app_data: {
      v: 1,
      kind: input.kind,
      userId: input.userId,
      reportId: input.reportId,
      totalSoldCount: input.totals.totalSoldCount,
      totalGrossProfit: input.totals.totalGrossProfit,
      fetchedAt: input.fetchedAt,
      currencyCode: input.currency.code,
      ...(input.timeZone ? { timeZone: input.timeZone } : {}),
    },
  });
}

export function buildTestPushPayload(input: { siteUrl: string; userId: string }): PushPayload {
  return finish({
    web_push: 8030,
    notification: {
      title: "Redports",
      body: "Test notification. Your daily updates will arrive like this.",
      navigate: siteLink(input.siteUrl, "/dashboard/account#notifications"),
      tag: "redports-test",
      lang: "en",
      dir: "ltr",
    },
    app_data: { v: 1, kind: "test", userId: input.userId },
  });
}

export function buildBroadcastPushPayload(input: {
  siteUrl: string;
  userId: string;
  broadcastId: string;
  title: string;
  message: string;
}): PushPayload {
  const flat = input.message.replace(/\s+/g, " ").trim();
  const body = flat.length > MAX_BROADCAST_BODY ? `${flat.slice(0, MAX_BROADCAST_BODY - 1)}…` : flat;
  return finish({
    web_push: 8030,
    notification: {
      title: shortName(input.title || "Redports"),
      body,
      navigate: siteLink(input.siteUrl, "/dashboard"),
      tag: `broadcast-${input.broadcastId}`,
      lang: "en",
      dir: "ltr",
    },
    app_data: { v: 1, kind: "broadcast", userId: input.userId },
  });
}
