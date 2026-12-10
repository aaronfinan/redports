import { isDailyUpdateDue, parseDailyUpdateSchedule, type DeliveryChannelName } from "@redports/core";
import type { SupabaseClient } from "@supabase/supabase-js";
import { enqueueReportAdded, type PushQueue } from "$lib/server/push";

/**
 * The report page's Delivery card: where a report's updates go
 * (app notifications, Telegram, both or neither) and when (daily schedule
 * and send mode). Report creation saves both channels off; this is step 2.
 */

export type DailyUpdateMode = "every_day" | "on_change";

export interface DeliverySettings {
  pushEnabled: boolean;
  telegramEnabled: boolean;
  /** Forced off when no channel is on: a daily update needs somewhere to go. */
  dailyUpdates: boolean;
  /** Null when the schedule fields weren't sent (they're disabled with no channel): keep the saved one. */
  schedule: { time: string; timeZone: string } | null;
  /** Null when not sent: keep the saved one. */
  mode: DailyUpdateMode | null;
}

export type ParsedDelivery = { ok: true; settings: DeliverySettings } | { ok: false; error: string };

/** Reads the Delivery card form. Pure. */
export function parseDeliveryForm(form: FormData): ParsedDelivery {
  const pushEnabled = form.get("pushEnabled") === "on";
  const telegramEnabled = form.get("telegramEnabled") === "on";
  const hasChannel = pushEnabled || telegramEnabled;
  const dailyUpdates = hasChannel && form.get("dailyUpdates") === "on";

  let schedule: DeliverySettings["schedule"] = null;
  const timeSent = form.has("dailyUpdateTime") || form.has("dailyUpdateTimezone");
  if (timeSent) {
    const parsed = parseDailyUpdateSchedule(form.get("dailyUpdateTime"), form.get("dailyUpdateTimezone"));
    if (!parsed.ok) {
      if (dailyUpdates) return { ok: false, error: parsed.error };
    } else {
      schedule = { time: parsed.schedule.time, timeZone: parsed.schedule.timeZone };
    }
  } else if (dailyUpdates) {
    return { ok: false, error: "Choose a time for the daily update." };
  }

  const rawMode = form.get("dailyUpdateMode");
  const mode: DailyUpdateMode | null =
    rawMode === "on_change" ? "on_change" : rawMode === "every_day" ? "every_day" : null;

  return { ok: true, settings: { pushEnabled, telegramEnabled, dailyUpdates, schedule, mode } };
}

interface SavedReportRow {
  id: string;
  is_active: boolean | null;
  push_enabled: boolean | null;
  telegram_enabled: boolean | null;
  daily_updates: boolean | null;
  daily_update_time: string;
  daily_update_timezone: string;
}

export interface DeliveryContext {
  /** The signed-in user's client (RLS applies). Channel and schedule columns are user-writable. */
  userClient: SupabaseClient;
  /** Service-role client: server-only columns and message_log reads. */
  admin: SupabaseClient;
  queue: PushQueue | undefined;
  userId: string;
  reportId: string;
  /** The report is shared with userId, not theirs: their own settings and "connected" messages. */
  shared?: boolean;
  now?: Date;
}

export type SaveDeliveryResult =
  | {
      ok: true;
      pushEnabled: boolean;
      telegramEnabled: boolean;
      dailyUpdates: boolean;
      /** Channels switched on by this save. */
      newlyEnabled: DeliveryChannelName[];
      /** Channels the "connected" message was queued for. */
      reportAddedQueued: DeliveryChannelName[];
      /** Daily updates were turned on after today's send time, so today is marked done. */
      skippedToday: boolean;
      telegramLinked: boolean;
      pushDeviceCount: number;
    }
  | { ok: false; status: number; error: string };

export interface DeliveryReach {
  telegramLinked: boolean;
  pushDeviceCount: number;
}

/** Where this account can actually receive messages right now. User client (RLS). */
export async function loadDeliveryReach(userClient: SupabaseClient, userId: string): Promise<DeliveryReach> {
  const [{ data: profile }, { count }] = await Promise.all([
    userClient.from("profiles").select("telegram_linked_at").eq("id", userId).maybeSingle(),
    userClient.from("push_subscriptions").select("id", { count: "exact", head: true }),
  ]);
  return { telegramLinked: Boolean(profile?.telegram_linked_at), pushDeviceCount: count ?? 0 };
}

interface ReportAddedLogRow {
  channel: string | null;
  summary: string | null;
  metadata: { kind?: unknown; channels?: Record<string, unknown> } | null;
}

/**
 * Channels this report's "connected" message has already gone to, from
 * message_log (written by ingest; older rows by the web app's old
 * Telegram send). The message goes once per channel per report.
 */
export async function reportAddedChannelsSent(
  admin: SupabaseClient,
  reportId: string,
  /** For a shared report: only this recipient's messages count. */
  recipientId?: string,
): Promise<Set<DeliveryChannelName>> {
  let query = admin
    .from("message_log")
    .select("channel, summary, metadata")
    .eq("report_id", reportId)
    .eq("direction", "outbound");
  if (recipientId) query = query.eq("user_id", recipientId);
  const { data, error } = await query.or("summary.eq.report_added,metadata->>kind.eq.report_added").limit(20);
  const sent = new Set<DeliveryChannelName>();
  if (error) {
    // Unknown: assume both went, so nobody gets a duplicate.
    console.error(`Report ${reportId}: report-added log read failed (${error.code ?? "unknown"}).`);
    sent.add("push");
    sent.add("telegram");
    return sent;
  }
  for (const row of (data ?? []) as ReportAddedLogRow[]) {
    const channels = row.metadata?.channels;
    if (channels && typeof channels === "object") {
      if ("push" in channels) sent.add("push");
      if ("telegram" in channels) sent.add("telegram");
    } else if (row.channel === "telegram") {
      sent.add("telegram");
    }
  }
  return sent;
}

/** A report's "connected" message is queued at most once per channel in this window. */
export const REPORT_ADDED_CLAIM_SECONDS = 60;

/**
 * Claims the right to queue the "connected" message for one report and
 * channel (claim_report_added: one conditional upsert, exact across
 * Workers). Without it, repeated requests could queue many sends, and
 * Red61 fetches, before ingest writes message_log. Fails closed.
 */
export async function claimReportAdded(
  admin: SupabaseClient,
  reportId: string,
  channel: DeliveryChannelName,
  /** For a shared report: the recipient's own claim. */
  recipientId?: string,
): Promise<boolean> {
  const { data, error } = recipientId
    ? await admin.rpc("claim_share_report_added", {
        p_report_id: reportId,
        p_user_id: recipientId,
        p_channel: channel,
        p_min_interval_seconds: REPORT_ADDED_CLAIM_SECONDS,
      })
    : await admin.rpc("claim_report_added", {
        p_report_id: reportId,
        p_channel: channel,
        p_min_interval_seconds: REPORT_ADDED_CLAIM_SECONDS,
      });
  if (error) {
    console.error(`Report ${reportId}: report-added claim failed (${error.code ?? "unknown"}).`);
    return false;
  }
  return data === true;
}

/**
 * Queues the "connected" message for `channels` that are on for the
 * report, can be delivered now (a push device; Telegram linked), haven't
 * had it yet and weren't queued in the last minute. Ingest fetches the
 * figures itself; nothing is stored here.
 */
export async function queueReportAddedIfDue(
  context: DeliveryContext,
  input: { channels: DeliveryChannelName[]; enabled: Record<DeliveryChannelName, boolean>; reach: DeliveryReach },
): Promise<DeliveryChannelName[]> {
  const deliverable = input.channels.filter(
    (channel) =>
      input.enabled[channel] &&
      (channel === "push" ? input.reach.pushDeviceCount > 0 : input.reach.telegramLinked),
  );
  if (deliverable.length === 0) return [];
  const recipientId = context.shared ? context.userId : undefined;
  const sent = await reportAddedChannelsSent(context.admin, context.reportId, recipientId);
  const unsent = deliverable.filter((channel) => !sent.has(channel));
  if (unsent.length === 0) return [];
  const due: DeliveryChannelName[] = [];
  for (const channel of unsent) {
    if (await claimReportAdded(context.admin, context.reportId, channel, recipientId)) due.push(channel);
  }
  if (due.length === 0) return [];
  const queued = await enqueueReportAdded(context.queue, {
    userId: context.userId,
    reportId: context.reportId,
    channels: due,
  });
  return queued ? due : [];
}

/**
 * Saves the Delivery card. Writes the channel flags, schedule and mode
 * through the user's client; then, through the service-role client:
 * - if this save turns daily updates on after today's send time, marks
 *   today done so no daily update lands on top of the
 *   "connected" message;
 * - queues the "connected" message for channels switched on now.
 */
export async function saveDeliverySettings(
  context: DeliveryContext,
  settings: DeliverySettings,
): Promise<SaveDeliveryResult> {
  const now = context.now ?? new Date();
  const { data: reportData } = await context.userClient
    .from("reports")
    .select("id, is_active, push_enabled, telegram_enabled, daily_updates, daily_update_time, daily_update_timezone")
    .eq("id", context.reportId)
    .eq("user_id", context.userId)
    .maybeSingle();
  const report = reportData as SavedReportRow | null;
  if (!report) return { ok: false, status: 404, error: "Report not found." };
  if (report.is_active === false) {
    return { ok: false, status: 400, error: "This report is paused. Activate it to change its updates." };
  }

  const update: Record<string, unknown> = {
    push_enabled: settings.pushEnabled,
    telegram_enabled: settings.telegramEnabled,
    daily_updates: settings.dailyUpdates,
  };
  if (settings.schedule) {
    update.daily_update_time = settings.schedule.time;
    update.daily_update_timezone = settings.schedule.timeZone;
  }
  if (settings.mode) update.daily_update_mode = settings.mode;

  const { error: saveError } = await context.userClient
    .from("reports")
    .update(update)
    .eq("id", context.reportId)
    .eq("user_id", context.userId);
  if (saveError) {
    console.error(`Report ${context.reportId}: delivery save failed (${saveError.code ?? "unknown"}).`);
    return { ok: false, status: 400, error: "Couldn't save. Try again." };
  }

  // Setting a schedule.
  let skippedToday = false;
  const turnedOn = settings.dailyUpdates && report.daily_updates !== true;
  if (turnedOn) {
    const time = settings.schedule?.time ?? report.daily_update_time;
    const timeZone = settings.schedule?.timeZone ?? report.daily_update_timezone;
    if (isDailyUpdateDue({ dailyUpdateTime: time, dailyUpdateTimeZone: timeZone, lastDailyCheckAt: null, now })) {
      const stamp = now.toISOString();
      const { error } = await context.admin
        .from("reports")
        .update({ last_daily_check_at: stamp, daily_completed_at: stamp })
        .eq("id", context.reportId);
      if (error) {
        // Worst case: one daily update today on top of the "connected" message.
        console.error(`Report ${context.reportId}: could not mark today done (${error.code ?? "unknown"}).`);
      } else {
        skippedToday = true;
      }
    }
  }

  const newlyEnabled: DeliveryChannelName[] = [];
  if (settings.pushEnabled && report.push_enabled !== true) newlyEnabled.push("push");
  if (settings.telegramEnabled && report.telegram_enabled !== true) newlyEnabled.push("telegram");

  const reach = await loadDeliveryReach(context.userClient, context.userId);
  const reportAddedQueued = await queueReportAddedIfDue(context, {
    channels: newlyEnabled,
    enabled: { push: settings.pushEnabled, telegram: settings.telegramEnabled },
    reach,
  });

  return {
    ok: true,
    pushEnabled: settings.pushEnabled,
    telegramEnabled: settings.telegramEnabled,
    dailyUpdates: settings.dailyUpdates,
    newlyEnabled,
    reportAddedQueued,
    skippedToday,
    telegramLinked: reach.telegramLinked,
    pushDeviceCount: reach.pushDeviceCount,
  };
}

/**
 * A channel became deliverable after the card was saved: this device's
 * notifications were turned on, or Telegram was linked. Sends the
 * "connected" message if the report has that channel on and hasn't had it.
 */
export async function channelReadyForReport(
  context: DeliveryContext,
  channel: DeliveryChannelName,
): Promise<{ ok: true; queued: boolean } | { ok: false; status: number; error: string }> {
  const { data } = await context.userClient
    .from("reports")
    .select("id, is_active, push_enabled, telegram_enabled")
    .eq("id", context.reportId)
    .eq("user_id", context.userId)
    .maybeSingle();
  let report = data as Pick<SavedReportRow, "id" | "is_active" | "push_enabled" | "telegram_enabled"> | null;
  let shared = false;
  if (!report) {
    // Shared with this user: their own channels.
    const { data: rows, error } = await context.admin.rpc("list_shared_reports", {
      p_user_id: context.userId,
      p_report_id: context.reportId,
    });
    if (error) {
      console.error(`Report ${context.reportId}: shared channel load failed (${error.code ?? "unknown"}).`);
      return { ok: false, status: 500, error: "Couldn't check the report. Try again." };
    }
    report = ((rows ?? []) as SavedReportRow[])[0] ?? null;
    shared = true;
  }
  if (!report) return { ok: false, status: 404, error: "Report not found." };
  if (report.is_active === false) return { ok: true, queued: false };
  const reach = await loadDeliveryReach(context.userClient, context.userId);
  const queued = await queueReportAddedIfDue({ ...context, shared }, {
    channels: [channel],
    enabled: { push: report.push_enabled === true, telegram: report.telegram_enabled === true },
    reach,
  });
  return { ok: true, queued: queued.length > 0 };
}

/**
 * The Delivery card on a report shared with this user: their own channels,
 * schedule and mode, on their report_shares row (migration 0010). Written
 * through the user's client, which may change only these columns of their
 * own row. As for the owner, turning daily updates on after today's send
 * time marks today done, and channels switched on get the "connected"
 * message, once per channel per recipient.
 */
export async function saveShareDeliverySettings(
  context: DeliveryContext,
  settings: DeliverySettings,
): Promise<SaveDeliveryResult> {
  const now = context.now ?? new Date();
  const { data, error: loadError } = await context.admin.rpc("list_shared_reports", {
    p_user_id: context.userId,
    p_report_id: context.reportId,
  });
  if (loadError) {
    console.error(`Report ${context.reportId}: shared delivery load failed (${loadError.code ?? "unknown"}).`);
    return { ok: false, status: 500, error: "Couldn't save. Try again." };
  }
  const share = ((data ?? []) as SavedReportRow[])[0];
  if (!share) return { ok: false, status: 404, error: "Report not found." };
  if (share.is_active === false) {
    return { ok: false, status: 400, error: "Paused by the owner. Updates can be changed once it's activated." };
  }

  const update: Record<string, unknown> = {
    push_enabled: settings.pushEnabled,
    telegram_enabled: settings.telegramEnabled,
    daily_updates: settings.dailyUpdates,
  };
  if (settings.schedule) {
    update.daily_update_time = settings.schedule.time;
    update.daily_update_timezone = settings.schedule.timeZone;
  }
  if (settings.mode) update.daily_update_mode = settings.mode;

  const { data: saved, error: saveError } = await context.userClient
    .from("report_shares")
    .update(update)
    .eq("report_id", context.reportId)
    .eq("user_id", context.userId)
    .select("report_id");
  if (saveError || !saved || (saved as unknown[]).length === 0) {
    console.error(`Report ${context.reportId}: shared delivery save failed (${saveError?.code ?? "no row"}).`);
    return { ok: false, status: 400, error: "Couldn't save. Try again." };
  }

  let skippedToday = false;
  if (settings.dailyUpdates && share.daily_updates !== true) {
    const time = settings.schedule?.time ?? share.daily_update_time;
    const timeZone = settings.schedule?.timeZone ?? share.daily_update_timezone;
    if (isDailyUpdateDue({ dailyUpdateTime: time, dailyUpdateTimeZone: timeZone, lastDailyCheckAt: null, now })) {
      const stamp = now.toISOString();
      const { error } = await context.admin
        .from("report_shares")
        .update({ last_daily_check_at: stamp, daily_completed_at: stamp })
        .eq("report_id", context.reportId)
        .eq("user_id", context.userId);
      if (error) {
        console.error(`Report ${context.reportId}: could not mark today done (${error.code ?? "unknown"}).`);
      } else {
        skippedToday = true;
      }
    }
  }

  const newlyEnabled: DeliveryChannelName[] = [];
  if (settings.pushEnabled && share.push_enabled !== true) newlyEnabled.push("push");
  if (settings.telegramEnabled && share.telegram_enabled !== true) newlyEnabled.push("telegram");
  const reach = await loadDeliveryReach(context.userClient, context.userId);
  const reportAddedQueued = await queueReportAddedIfDue(
    { ...context, shared: true },
    { channels: newlyEnabled, enabled: { push: settings.pushEnabled, telegram: settings.telegramEnabled }, reach },
  );

  return {
    ok: true,
    pushEnabled: settings.pushEnabled,
    telegramEnabled: settings.telegramEnabled,
    dailyUpdates: settings.dailyUpdates,
    newlyEnabled,
    reportAddedQueued,
    skippedToday,
    telegramLinked: reach.telegramLinked,
    pushDeviceCount: reach.pushDeviceCount,
  };
}
