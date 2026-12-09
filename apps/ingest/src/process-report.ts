import {
  buildReportPushPayload,
  dailyFingerprint,
  detectCurrency,
  fetchRed61Report,
  fingerprintsMatch,
  formatDailyUpdateMessage,
  parseRed61Report,
  pushTopic,
  Red61FetchError,
  Red61ParseError,
  type CurrencyInfo,
} from "@redports/core";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptReportPassword } from "./credentials";
import type { Env } from "./env";
import { sendToUserDevices, type PushFanOutResult, type PushSender } from "./push-fanout";
import { createTelegramSender, type TelegramSender, type TelegramSendResult } from "./telegram-send";

interface DueReportRow {
  id: string;
  user_id: string;
  name: string;
  shareable_link: string;
  red61_username: string;
  red61_password_encrypted: string;
  daily_update_timezone: string | null;
  daily_update_mode: "every_day" | "on_change";
  last_sent_fingerprint: string | null;
  push_enabled: boolean;
  telegram_enabled: boolean;
  telegram_chat_id: number | null;
  telegram_linked_at: string | null;
  notify_show_sold: boolean | null;
  notify_show_gross: boolean | null;
  has_push_device: boolean;
}

const DUE_REPORT_COLUMNS =
  "id, user_id, name, shareable_link, red61_username, red61_password_encrypted, daily_update_timezone, daily_update_mode, last_sent_fingerprint, push_enabled, telegram_enabled, telegram_chat_id, telegram_linked_at, notify_show_sold, notify_show_gross, has_push_device";

export type ProcessOutcome =
  | { kind: "sent"; reportId: string }
  /** At least one channel succeeded and another failed; the day stays done. */
  | { kind: "partial"; reportId: string; reason: string }
  /** "Only when sales change" and nothing changed. */
  | { kind: "unchanged"; reportId: string }
  | { kind: "skipped"; reportId: string; reason: string }
  /** Queue retry (nothing was attempted against Red61, or the backoff RPC is unavailable). */
  | { kind: "retryable_error"; reportId: string; reason: string }
  /** A temporary failure: defer_daily_check set when the cron may try again. Ack, don't retry. */
  | { kind: "deferred"; reportId: string; reason: string }
  | { kind: "permanent_error"; reportId: string; reason: string };

/** Senders, injectable for tests. */
export interface ProcessDeps {
  sendPush?: PushSender;
  sendTelegram?: TelegramSender;
}

type ChannelStatus = "ok" | "retryable" | "failed" | "none";

export async function loadCurrencyOverrides(supabase: SupabaseClient): Promise<Map<string, CurrencyInfo>> {
  const { data } = await supabase.from("instances").select("hostname, currency_code, currency_symbol");
  const map = new Map<string, CurrencyInfo>();
  for (const row of data ?? []) {
    map.set(row.hostname, { code: row.currency_code, symbol: row.currency_symbol });
  }
  return map;
}

function telegramLinked(report: Pick<DueReportRow, "telegram_chat_id" | "telegram_linked_at">): boolean {
  return report.telegram_chat_id != null && report.telegram_linked_at != null;
}

/**
 * One report's daily update: claim the day, fetch Red61, decide
 * whether to send, send to each enabled channel, then forget the figures.
 * Only counts, timestamps, error text and (for "Only when sales change") a
 * keyed fingerprint are written back.
 */
export async function processReport(
  supabase: SupabaseClient,
  env: Env,
  currencyOverrides: Map<string, CurrencyInfo>,
  reportId: string,
  deps: ProcessDeps = {},
): Promise<ProcessOutcome> {
  // 1. Claim the day before anything else, so overlapping runs never both send.
  const { data: claimData, error: claimError } = await supabase.rpc("claim_daily_check", {
    p_report_id: reportId,
  });
  if (claimError) return { kind: "retryable_error", reportId, reason: `Claim failed (${claimError.code ?? "unknown"})` };
  const claim = typeof claimData === "string" ? claimData : null;
  if (!claim) return { kind: "skipped", reportId, reason: "Already sent today, or another run has it" };

  /** Finish the day: only touches the row while our claim still holds it. */
  const complete = async (extra: Record<string, unknown> = {}) => {
    const now = new Date().toISOString();
    await supabase
      .from("reports")
      .update({ ...extra, daily_completed_at: now, last_daily_check_at: now })
      .eq("id", reportId)
      .eq("daily_claimed_at", claim);
  };
  /** Give the day back so the queue's retry can claim it again. */
  const release = async (extra: Record<string, unknown> = {}) => {
    await supabase
      .from("reports")
      .update({ ...extra, daily_claimed_at: null })
      .eq("id", reportId)
      .eq("daily_claimed_at", claim);
  };
  /**
   * A failure that may clear up (Red61 or every channel down): count the
   * attempt and back off (10 min, 1 h, 3 h), finishing the day after the
   * fourth, instead of retrying all day. See defer_daily_check.
   */
  const retryLater = async (reason: string, lastCheckError: string): Promise<ProcessOutcome> => {
    const { data, error } = await supabase.rpc("defer_daily_check", {
      p_report_id: reportId,
      p_claim: claim,
      p_error: lastCheckError,
    });
    if (error) {
      // Backoff unavailable (e.g. the migration isn't applied yet): fall
      // back to the queue's own retries.
      console.error(`Report ${reportId}: defer_daily_check failed (${error.code ?? "unknown"}).`);
      await release({ last_check_error: lastCheckError });
      return { kind: "retryable_error", reportId, reason };
    }
    if (data === "exhausted") return { kind: "permanent_error", reportId, reason: `${reason} (gave up for today)` };
    if (data === "deferred") return { kind: "deferred", reportId, reason };
    return { kind: "skipped", reportId, reason: `${reason} (claim no longer held)` };
  };

  // Anything thrown after the claim (a fingerprint error, a bug) must not
  // leave the day claimed for 30 minutes while the queue's retry acks
  // "already sent": give the day back with a backoff (retryLater). Once a channel may have
  // been sent to, finish the day instead, so nobody gets it twice.
  const progress = { sendsStarted: false };
  try {
    return await sendClaimedDay({
      supabase,
      env,
      currencyOverrides,
      reportId,
      deps,
      complete,
      release,
      retryLater,
      claim,
      progress,
    });
  } catch (err) {
    const name = err instanceof Error ? err.name : "unknown";
    console.error(`Report ${reportId}: daily update threw (${name}).`);
    try {
      if (progress.sendsStarted) {
        await complete({ last_check_error: "Couldn't deliver the daily update." });
        return { kind: "permanent_error", reportId, reason: `Failed after sending (${name})` };
      }
      // Backs off like any other temporary failure, so a bug can't loop all day.
      return await retryLater(`Failed before sending (${name})`, "Couldn't check the report; retrying later.");
    } catch {
      // The claim goes stale after 30 minutes anyway.
      return { kind: "retryable_error", reportId, reason: `Failed before sending (${name})` };
    }
  }
}

interface ClaimedDayContext {
  supabase: SupabaseClient;
  env: Env;
  currencyOverrides: Map<string, CurrencyInfo>;
  reportId: string;
  deps: ProcessDeps;
  complete: (extra?: Record<string, unknown>) => Promise<void>;
  release: (extra?: Record<string, unknown>) => Promise<void>;
  retryLater: (reason: string, lastCheckError: string) => Promise<ProcessOutcome>;
  claim: string;
  progress: { sendsStarted: boolean };
}

/** Steps 2-8 of processReport, run while holding the day's claim. */
async function sendClaimedDay(context: ClaimedDayContext): Promise<ProcessOutcome> {
  const { supabase, env, currencyOverrides, reportId, deps, complete, release, retryLater } = context;

  // 2. Load what the send needs.
  const { data, error: loadError } = await supabase
    .from("reports_due_daily")
    .select(DUE_REPORT_COLUMNS)
    .eq("id", reportId)
    .maybeSingle();
  if (loadError) {
    await release();
    return { kind: "retryable_error", reportId, reason: `Load failed (${loadError.code ?? "unknown"})` };
  }
  const report = data as DueReportRow | null;
  if (!report) {
    // Daily updates off, paused, password rejected, or deleted since the cron ran.
    await release();
    return { kind: "skipped", reportId, reason: "Report no longer due" };
  }

  // 3. Don't read anyone's sales when nothing can be delivered.
  const wantPush = report.push_enabled && report.has_push_device;
  const wantTelegram = report.telegram_enabled && telegramLinked(report);
  if (!wantPush && !wantTelegram) {
    await complete();
    return {
      kind: "skipped",
      reportId,
      reason: report.push_enabled ? "Push enabled but no devices" : "No deliverable channel",
    };
  }

  // 4. Decrypt, fetch and parse.
  let password: string;
  try {
    password = await decryptReportPassword(supabase, env, report);
  } catch (err) {
    // A wrong key or a damaged/moved ciphertext: retrying today can't fix it.
    console.error(`Report ${reportId}: stored password couldn't be decrypted (${err instanceof Error ? err.name : "unknown"}).`);
    const message = "Couldn't read the stored Red61 password.";
    await complete({ last_check_error: message });
    return { kind: "permanent_error", reportId, reason: message };
  }

  let html: string;
  try {
    html = await fetchRed61Report(report.shareable_link, report.red61_username, password);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown fetch error";
    if (err instanceof Red61FetchError && (err.status === 401 || err.status === 403)) {
      // Stop every fetch (dashboard, bot, daily) until the password is re-entered,
      // so a stale password can't lock the user's real Red61 account.
      await complete({ last_check_error: message, credentials_invalid_at: new Date().toISOString() });
      return { kind: "permanent_error", reportId, reason: message };
    }
    if (err instanceof Red61FetchError && err.unsafeUrl) {
      // The link itself was refused (off the Red61 allow-list, a redirect,
      // too large): retrying today can't fix it.
      await complete({ last_check_error: message });
      return { kind: "permanent_error", reportId, reason: message };
    }
    if (err instanceof Red61FetchError && (err.status === 404 || err.status === 410)) {
      // The link is gone (report deleted or unshared on Red61): don't keep
      // asking for it all day. Tomorrow's send tries again.
      await complete({ last_check_error: message });
      return { kind: "permanent_error", reportId, reason: message };
    }
    return retryLater(message, message);
  }

  let parsed: ReturnType<typeof parseRed61Report>;
  try {
    parsed = parseRed61Report(html);
  } catch (err) {
    const message = err instanceof Red61ParseError ? err.message : "Unknown parse error";
    await complete({ last_check_error: message });
    return { kind: "permanent_error", reportId, reason: message };
  }

  const currency = detectCurrency(report.shareable_link, currencyOverrides);
  const fetchedAt = new Date().toISOString();
  const totals = { totalSoldCount: parsed.totalSoldCount, totalGrossProfit: parsed.totalGrossProfit };
  // Counts and error state only: never figures.
  const metadataUpdate = {
    num_events: parsed.eventCount,
    num_venues: parsed.venueCount,
    currency_code: currency.code,
    currency_symbol: currency.symbol,
    last_checked_at: fetchedAt,
    last_check_error: null,
  };

  // "Only when sales change": compare a keyed fingerprint, never the numbers.
  let fingerprint: string | null = null;
  if (report.daily_update_mode === "on_change") {
    fingerprint = await dailyFingerprint(env.FINGERPRINT_KEY, report.id, totals);
    if (fingerprintsMatch(report.last_sent_fingerprint, fingerprint)) {
      await complete(metadataUpdate);
      return { kind: "unchanged", reportId };
    }
  }

  const visible = {
    showSold: report.notify_show_sold !== false,
    showGross: report.notify_show_gross !== false,
  };

  // 5. Send to each enabled channel.
  const label = `Report ${report.id}`;
  context.progress.sendsStarted = true;
  const pushPromise: Promise<PushFanOutResult | null> = wantPush
    ? (async (): Promise<PushFanOutResult> => {
        try {
          return await sendToUserDevices(
            supabase,
            env,
            report.user_id,
            buildReportPushPayload({
              kind: "daily",
              siteUrl: env.SITE_URL,
              userId: report.user_id,
              reportId: report.id,
              reportName: report.name,
              totals,
              currency,
              fetchedAt,
              timeZone: report.daily_update_timezone,
              settings: visible,
            }),
            { topic: await pushTopic(report.id), send: deps.sendPush, label },
          );
        } catch (err) {
          // E.g. a VAPID key that won't load. Nothing was pushed, so treat it
          // as transient and let Telegram's result decide the day.
          console.error(`${label}: push send threw (${err instanceof Error ? err.name : "unknown"}).`);
          return { status: "retryable", sent: 0, failed: 0, gone: 0 };
        }
      })()
    : Promise.resolve(null);

  const telegramPromise: Promise<TelegramSendResult | null> = wantTelegram
    ? (async (): Promise<TelegramSendResult> => {
        try {
          return await (deps.sendTelegram ?? createTelegramSender(env))(
            report.telegram_chat_id!,
            formatDailyUpdateMessage(report.name, totals, currency, visible),
          );
        } catch (err) {
          console.error(`${label}: Telegram send threw (${err instanceof Error ? err.name : "unknown"}).`);
          return { status: "retryable", error: "Telegram send threw" };
        }
      })()
    : Promise.resolve(null);

  const [push, telegram] = await Promise.all([pushPromise, telegramPromise]);

  const channels: ChannelStatus[] = [];
  if (push) channels.push(push.status);
  if (telegram) channels.push(telegram.status);
  const attempted = channels.filter((status) => status !== "none");
  const anyOk = attempted.includes("ok");

  // 8. Outbound log: a fixed label and per-channel counts. No figures, no text.
  if (attempted.length > 0) {
    await supabase.from("message_log").insert({
      user_id: report.user_id,
      report_id: report.id,
      direction: "outbound",
      channel: push && push.status !== "none" ? "push" : "telegram",
      summary: "daily_update",
      metadata: {
        channels: {
          // Only channels that were attempted: "none" means no device took part.
          ...(push && push.status !== "none" ? { push: { sent: push.sent, failed: push.failed, gone: push.gone } } : {}),
          ...(telegram
            ? {
                telegram: {
                  ok: telegram.status === "ok",
                  message_id: telegram.status === "ok" ? telegram.messageId : null,
                },
              }
            : {}),
        },
      },
    });
  }

  const failures: string[] = [];
  if (push && push.status !== "ok" && push.status !== "none") failures.push(`push ${push.status}`);
  if (telegram && telegram.status !== "ok") failures.push(`telegram ${telegram.status}`);

  // 7. Per-channel retry rules.
  if (anyOk) {
    await complete({
      ...metadataUpdate,
      // Updated only once something was delivered.
      ...(fingerprint ? { last_sent_fingerprint: fingerprint } : {}),
    });
    if (failures.length > 0) return { kind: "partial", reportId, reason: failures.join(", ") };
    return { kind: "sent", reportId };
  }

  if (attempted.length === 0) {
    // Every device turned out to be gone or signed out.
    await complete(metadataUpdate);
    return { kind: "skipped", reportId, reason: "No device or chat accepted the update" };
  }

  if (attempted.every((status) => status === "retryable")) {
    // Keep the counts from this fetch; the claim and error go via retryLater.
    await supabase.from("reports").update(metadataUpdate).eq("id", reportId).eq("daily_claimed_at", context.claim);
    return retryLater(failures.join(", "), "Couldn't deliver the daily update; retrying.");
  }

  await complete({ ...metadataUpdate, last_check_error: "Couldn't deliver the daily update." });
  return { kind: "permanent_error", reportId, reason: failures.join(", ") };
}
