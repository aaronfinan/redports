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

/**
 * Whose daily update this is: the report owner's (settings and day state on
 * `reports`), or a recipient's (settings and day state on their
 * `report_shares` row). Either way the fetch uses the report's own link and
 * login, and what is learnt about the report itself (counts, currency, a
 * rejected password) is written to `reports`.
 */
export interface DailyTarget {
  reportId: string;
  /** Set for a shared report's recipient. */
  recipientId?: string;
}

/** Columns that describe the report, not this person's day. */
const REPORT_LEVEL_KEYS = new Set([
  "num_events",
  "num_venues",
  "currency_code",
  "currency_symbol",
  "last_checked_at",
  "credentials_invalid_at",
]);

export function targetLabel(target: DailyTarget): string {
  return target.recipientId ? `Report ${target.reportId} (shared with ${target.recipientId})` : `Report ${target.reportId}`;
}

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
  /**
   * Red61 fetches already made for these reports in this run, so the owner
   * and everyone a report is shared with share one fetch when their sends
   * are due together. Holds the page only while one queue message is
   * processed; nothing is stored.
   */
  fetchCache?: FetchCache;
}

type Red61Fetch = { ok: true; html: string } | { ok: false; stage: "decrypt" | "fetch"; error: unknown };
export type FetchCache = Map<string, Promise<Red61Fetch>>;

function fetchOnce(cache: FetchCache | undefined, reportId: string, run: () => Promise<Red61Fetch>): Promise<Red61Fetch> {
  if (!cache) return run();
  let pending = cache.get(reportId);
  if (!pending) {
    pending = run();
    cache.set(reportId, pending);
  }
  return pending;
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
  return processDailySend(supabase, env, currencyOverrides, { reportId }, deps);
}

/** A recipient's daily update for a report shared with them. */
export async function processSharedReport(
  supabase: SupabaseClient,
  env: Env,
  currencyOverrides: Map<string, CurrencyInfo>,
  reportId: string,
  recipientId: string,
  deps: ProcessDeps = {},
): Promise<ProcessOutcome> {
  return processDailySend(supabase, env, currencyOverrides, { reportId, recipientId }, deps);
}

/** Everyone due a daily update for one report in this run. */
export interface DailyGroup {
  reportId: string;
  owner: boolean;
  recipientIds: string[];
}

/** Reads a queue message, including the older one-target shapes. */
export function dailyGroupFromMessage(body: {
  reportId: string;
  owner?: boolean;
  recipientIds?: string[];
  recipientId?: string;
}): DailyGroup {
  const recipientIds = [
    ...new Set([...(Array.isArray(body.recipientIds) ? body.recipientIds : []), ...(body.recipientId ? [body.recipientId] : [])]),
  ].filter((id): id is string => typeof id === "string" && id.length > 0);
  const owner = typeof body.owner === "boolean" ? body.owner : recipientIds.length === 0;
  return { reportId: body.reportId, owner, recipientIds };
}

/**
 * Runs every daily update due for one report: the owner's first, then each
 * recipient's, one after another so they share one Red61 fetch. Each person
 * still claims their own day, decides for themselves whether anything is
 * sent (channels, "only when sales change") and backs off on their own.
 */
export async function processReportGroup(
  supabase: SupabaseClient,
  env: Env,
  currencyOverrides: Map<string, CurrencyInfo>,
  group: DailyGroup,
  deps: ProcessDeps = {},
): Promise<Array<{ target: DailyTarget; outcome: ProcessOutcome }>> {
  const shared: ProcessDeps = { ...deps, fetchCache: deps.fetchCache ?? new Map() };
  const targets: DailyTarget[] = [
    ...(group.owner ? [{ reportId: group.reportId }] : []),
    ...group.recipientIds.map((recipientId) => ({ reportId: group.reportId, recipientId })),
  ];
  const results: Array<{ target: DailyTarget; outcome: ProcessOutcome }> = [];
  for (const target of targets) {
    results.push({ target, outcome: await processDailySend(supabase, env, currencyOverrides, target, shared) });
  }
  return results;
}

async function processDailySend(
  supabase: SupabaseClient,
  env: Env,
  currencyOverrides: Map<string, CurrencyInfo>,
  target: DailyTarget,
  deps: ProcessDeps,
): Promise<ProcessOutcome> {
  const { reportId, recipientId } = target;
  const shared = recipientId !== undefined;

  // 1. Claim the day before anything else, so overlapping runs never both send.
  const { data: claimData, error: claimError } = shared
    ? await supabase.rpc("claim_share_daily_check", { p_report_id: reportId, p_user_id: recipientId })
    : await supabase.rpc("claim_daily_check", { p_report_id: reportId });
  if (claimError) return { kind: "retryable_error", reportId, reason: `Claim failed (${claimError.code ?? "unknown"})` };
  const claim = typeof claimData === "string" ? claimData : null;
  if (!claim) return { kind: "skipped", reportId, reason: "Already sent today, or another run has it" };

  /**
   * Writes day state while our claim still holds the day. For a recipient,
   * what describes the report itself goes to `reports` and the rest to
   * their `report_shares` row.
   */
  const write = async (values: Record<string, unknown>) => {
    if (!shared) {
      await supabase.from("reports").update(values).eq("id", reportId).eq("daily_claimed_at", claim);
      return;
    }
    const reportLevel: Record<string, unknown> = {};
    const own: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(values)) {
      if (REPORT_LEVEL_KEYS.has(key)) reportLevel[key] = value;
      else own[key] = value;
    }
    if (Object.keys(reportLevel).length > 0) {
      await supabase.from("reports").update(reportLevel).eq("id", reportId);
    }
    if (Object.keys(own).length > 0) {
      await supabase
        .from("report_shares")
        .update(own)
        .eq("report_id", reportId)
        .eq("user_id", recipientId)
        .eq("daily_claimed_at", claim);
    }
  };
  /** Finish the day: only touches the row while our claim still holds it. */
  const complete = async (extra: Record<string, unknown> = {}) => {
    const now = new Date().toISOString();
    await write({ ...extra, daily_completed_at: now, last_daily_check_at: now });
  };
  /** Give the day back so the queue's retry can claim it again. */
  const release = async (extra: Record<string, unknown> = {}) => {
    await write({ ...extra, daily_claimed_at: null });
  };
  /**
   * A failure that may clear up (Red61 or every channel down): count the
   * attempt and back off (10 min, 1 h, 3 h), finishing the day after the
   * fourth, instead of retrying all day. See defer_daily_check.
   */
  const retryLater = async (reason: string, lastCheckError: string): Promise<ProcessOutcome> => {
    const { data, error } = shared
      ? await supabase.rpc("defer_share_daily_check", {
          p_report_id: reportId,
          p_user_id: recipientId,
          p_claim: claim,
          p_error: lastCheckError,
        })
      : await supabase.rpc("defer_daily_check", {
          p_report_id: reportId,
          p_claim: claim,
          p_error: lastCheckError,
        });
    if (error) {
      // Backoff unavailable (e.g. the migration isn't applied yet): fall
      // back to the queue's own retries.
      console.error(`${targetLabel(target)}: daily back-off failed (${error.code ?? "unknown"}).`);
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
      target,
      deps,
      write,
      complete,
      release,
      retryLater,
      claim,
      progress,
    });
  } catch (err) {
    const name = err instanceof Error ? err.name : "unknown";
    console.error(`${targetLabel(target)}: daily update threw (${name}).`);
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
  target: DailyTarget;
  deps: ProcessDeps;
  write: (values: Record<string, unknown>) => Promise<void>;
  complete: (extra?: Record<string, unknown>) => Promise<void>;
  release: (extra?: Record<string, unknown>) => Promise<void>;
  retryLater: (reason: string, lastCheckError: string) => Promise<ProcessOutcome>;
  claim: string;
  progress: { sendsStarted: boolean };
}

/** Steps 2-8 of processReport, run while holding the day's claim. */
async function sendClaimedDay(context: ClaimedDayContext): Promise<ProcessOutcome> {
  const { supabase, env, currencyOverrides, reportId, target, deps, complete, release, retryLater } = context;

  // 2. Load what the send needs: the report's link and login, with this
  // person's settings and channels.
  const query = target.recipientId
    ? supabase
        .from("report_shares_due_daily")
        .select(DUE_REPORT_COLUMNS)
        .eq("id", reportId)
        .eq("user_id", target.recipientId)
    : supabase.from("reports_due_daily").select(DUE_REPORT_COLUMNS).eq("id", reportId);
  const { data, error: loadError } = await query.maybeSingle();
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

  // 4. Decrypt, fetch and parse: once per report per run (fetchCache).
  const fetched = await fetchOnce(deps.fetchCache, reportId, async (): Promise<Red61Fetch> => {
    let password: string;
    try {
      password = await decryptReportPassword(supabase, env, report);
    } catch (error) {
      return { ok: false, stage: "decrypt", error };
    }
    try {
      return { ok: true, html: await fetchRed61Report(report.shareable_link, report.red61_username, password) };
    } catch (error) {
      return { ok: false, stage: "fetch", error };
    }
  });

  if (!fetched.ok && fetched.stage === "decrypt") {
    // A wrong key or a damaged/moved ciphertext: retrying today can't fix it.
    const err = fetched.error;
    console.error(`${targetLabel(target)}: stored password couldn't be decrypted (${err instanceof Error ? err.name : "unknown"}).`);
    const message = "Couldn't read the stored Red61 password.";
    await complete({ last_check_error: message });
    return { kind: "permanent_error", reportId, reason: message };
  }

  let html: string;
  if (fetched.ok) {
    html = fetched.html;
  } else {
    const err = fetched.error;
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
  const label = targetLabel(target);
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
    await context.write(metadataUpdate);
    return retryLater(failures.join(", "), "Couldn't deliver the daily update; retrying.");
  }

  await complete({ ...metadataUpdate, last_check_error: "Couldn't deliver the daily update." });
  return { kind: "permanent_error", reportId, reason: failures.join(", ") };
}
