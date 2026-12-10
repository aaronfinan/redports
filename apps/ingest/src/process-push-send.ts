import {
  buildReportPushPayload,
  buildTestPushPayload,
  detectCurrency,
  fetchRed61Report,
  formatReportAddedMessage,
  isPushSendMessage,
  parseRed61Report,
  pushTopic,
  Red61FetchError,
  type CurrencyInfo,
} from "@redports/core";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptReportPassword } from "./credentials";
import type { Env } from "./env";
import { sendToUserDevices, type PushFanOutResult, type PushSender } from "./push-fanout";
import { createTelegramSender, type TelegramSender, type TelegramSendResult } from "./telegram-send";

export type PushSendOutcome = "ack" | "retry";

export interface PushSendDeps {
  sendPush?: PushSender;
  sendTelegram?: TelegramSender;
}

interface ReportRow {
  id: string;
  user_id: string;
  name: string;
  shareable_link: string;
  red61_username: string;
  red61_password_encrypted: string;
  is_active: boolean | null;
  credentials_invalid_at: string | null;
  push_enabled: boolean;
  telegram_enabled: boolean;
  daily_update_timezone: string | null;
}

interface ProfileRow {
  telegram_chat_id: number | null;
  telegram_linked_at: string | null;
  notify_show_sold: boolean | null;
  notify_show_gross: boolean | null;
}

/**
 * Consumer for `redports-push-sends`: the web app's "Send
 * test" and report-added messages. Only this Worker holds the VAPID private
 * key. Messages carry IDs only; the report is fetched here and forgotten.
 */
export async function processPushSend(
  supabase: SupabaseClient,
  env: Env,
  currencyOverrides: Map<string, CurrencyInfo>,
  body: unknown,
  deps: PushSendDeps = {},
): Promise<PushSendOutcome> {
  if (!isPushSendMessage(body)) {
    console.error("Push send: dropped a malformed message.");
    return "ack";
  }

  if (body.kind === "test") {
    const result = await sendToUserDevices(
      supabase,
      env,
      body.userId,
      buildTestPushPayload({ siteUrl: env.SITE_URL, userId: body.userId }),
      { subscriptionId: body.subscriptionId, send: deps.sendPush, label: "Test push" },
    );
    console.log(JSON.stringify({ event: "push_test", status: result.status, sent: result.sent }));
    return result.status === "retryable" ? "retry" : "ack";
  }

  // report_added: to the owner, or to someone the report is shared with.
  const label = `Report ${body.reportId} added`;
  const { data: reportData, error: reportError } = await supabase
    .from("reports")
    .select(
      "id, user_id, name, shareable_link, red61_username, red61_password_encrypted, is_active, credentials_invalid_at, push_enabled, telegram_enabled, daily_update_timezone",
    )
    .eq("id", body.reportId)
    .maybeSingle();
  if (reportError) return "retry";
  let report = reportData as ReportRow | null;
  if (report && report.user_id !== body.userId) {
    // Not the owner: their own channels and time zone, from their share.
    const { data: shareData, error: shareError } = await supabase
      .from("report_shares")
      .select("push_enabled, telegram_enabled, daily_update_timezone")
      .eq("report_id", body.reportId)
      .eq("user_id", body.userId)
      .maybeSingle();
    if (shareError) return "retry";
    const share = shareData as Pick<ReportRow, "push_enabled" | "telegram_enabled" | "daily_update_timezone"> | null;
    report = share ? { ...report, ...share, user_id: body.userId } : null;
  }
  if (!report || report.is_active === false || report.credentials_invalid_at) {
    console.log(`${label}: skipped (gone, unshared, paused or password rejected).`);
    return "ack";
  }

  const { data: profileData, error: profileError } = await supabase
    .from("profiles")
    .select("telegram_chat_id, telegram_linked_at, notify_show_sold, notify_show_gross")
    .eq("id", report.user_id)
    .maybeSingle();
  if (profileError) return "retry";
  const profile = (profileData ?? {
    telegram_chat_id: null,
    telegram_linked_at: null,
    notify_show_sold: true,
    notify_show_gross: true,
  }) as ProfileRow;

  // Only channels that were just switched on and are still on.
  const wantPush = body.channels.includes("push") && report.push_enabled;
  const wantTelegram =
    body.channels.includes("telegram") &&
    report.telegram_enabled &&
    profile.telegram_chat_id != null &&
    profile.telegram_linked_at != null;
  if (!wantPush && !wantTelegram) return "ack";

  let password: string;
  try {
    password = await decryptReportPassword(supabase, env, report);
  } catch (err) {
    // A wrong key or a damaged/moved ciphertext: a retry can't fix it.
    console.error(`${label}: stored password couldn't be decrypted (${err instanceof Error ? err.name : "unknown"}).`);
    return "ack";
  }

  let parsed: ReturnType<typeof parseRed61Report>;
  try {
    parsed = parseRed61Report(await fetchRed61Report(report.shareable_link, report.red61_username, password));
  } catch (err) {
    if (err instanceof Red61FetchError && (err.status === 401 || err.status === 403)) {
      await supabase
        .from("reports")
        .update({ credentials_invalid_at: new Date().toISOString(), last_check_error: err.message })
        .eq("id", report.id);
      return "ack";
    }
    // A refused link (Red61FetchError.unsafeUrl) has no status either, but
    // a retry can't fix it, nor can a link that's gone (404/410); network
    // errors and other HTTP failures can recover.
    const retryable =
      err instanceof Red61FetchError && !err.unsafeUrl && err.status !== 404 && err.status !== 410;
    console.error(`${label}: Red61 fetch failed (${err instanceof Error ? err.name : "unknown"}).`);
    return retryable ? "retry" : "ack";
  }

  const currency = detectCurrency(report.shareable_link, currencyOverrides);
  const totals = { totalSoldCount: parsed.totalSoldCount, totalGrossProfit: parsed.totalGrossProfit };
  const visible = { showSold: profile.notify_show_sold !== false, showGross: profile.notify_show_gross !== false };
  const fetchedAt = new Date().toISOString();

  // Each channel catches its own errors: a throw here would retry the whole
  // message and resend a channel that already got through.
  const [push, telegram] = await Promise.all([
    wantPush
      ? (async (): Promise<PushFanOutResult> => {
          try {
            return await sendToUserDevices(
              supabase,
              env,
              report.user_id,
              buildReportPushPayload({
                kind: "report_added",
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
            // E.g. a VAPID key that won't load. Nothing was pushed.
            console.error(`${label}: push send threw (${err instanceof Error ? err.name : "unknown"}).`);
            return { status: "retryable", sent: 0, failed: 0, gone: 0 };
          }
        })()
      : Promise.resolve(null),
    wantTelegram
      ? (async (): Promise<TelegramSendResult> => {
          try {
            return await (deps.sendTelegram ?? createTelegramSender(env))(
              profile.telegram_chat_id!,
              formatReportAddedMessage(report.name, totals, currency, visible),
            );
          } catch (err) {
            console.error(`${label}: Telegram send threw (${err instanceof Error ? err.name : "unknown"}).`);
            return { status: "retryable", error: "Telegram send threw" };
          }
        })()
      : Promise.resolve<TelegramSendResult | null>(null),
  ]);

  const statuses = [push?.status, telegram?.status].filter(
    (status): status is "ok" | "retryable" | "failed" => status !== undefined && status !== "none",
  );
  if (statuses.length > 0) {
    await supabase.from("message_log").insert({
      user_id: report.user_id,
      report_id: report.id,
      direction: "outbound",
      channel: push && push.status !== "none" ? "push" : "telegram",
      summary: "report_added",
      metadata: {
        channels: {
          // Only channels that were attempted. delivery.ts reads these keys
          // as "already sent", so a push with no device must not log one.
          ...(push && push.status !== "none" ? { push: { sent: push.sent, failed: push.failed, gone: push.gone } } : {}),
          ...(telegram
            ? { telegram: { ok: telegram.status === "ok", message_id: telegram.status === "ok" ? telegram.messageId : null } }
            : {}),
        },
      },
    });
  }

  // Retry only when nothing got through and every failure was transient,
  // so a channel that already succeeded is never sent twice.
  if (statuses.length > 0 && !statuses.includes("ok") && statuses.every((status) => status === "retryable")) {
    return "retry";
  }
  return "ack";
}
