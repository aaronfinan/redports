import { scheduledDayInTimeZone } from "@redports/core";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Dead-letter queue consumer. Messages land here after
 * their retries are used up. Log one structured alert line per batch (IDs
 * only; queue bodies never carry figures) and ack, so the DLQ depth stays a
 * count of incidents rather than growing forever. Alert on
 * `"alert":"dlq_messages"` in Workers Observability.
 */
export function handleDeadLetterBatch(batch: MessageBatch<unknown>): void {
  const ids: string[] = [];
  for (const message of batch.messages) {
    const body = message.body as Record<string, unknown> | null;
    const id = body && typeof body === "object" ? (body.reportId ?? body.deliveryId ?? body.kind) : null;
    if (typeof id === "string") ids.push(id);
    message.ack();
  }
  console.error(
    JSON.stringify({ alert: "dlq_messages", queue: batch.queue, count: batch.messages.length, ids: ids.slice(0, 50) }),
  );
}

interface DueRow {
  id: string;
  created_at: string;
  daily_completed_at: string | null;
  daily_update_time: string;
  daily_update_timezone: string | null;
}

/** How long after its send time a day's send may still be retrying before it counts as missed. */
export const MISSED_GRACE_HOURS = 3;
/** A brand-new report that has never sent gets this long before it can count as missed. */
const NEW_REPORT_GRACE_HOURS = 48;
const HOUR_MS = 60 * 60 * 1000;

/**
 * Due reports whose last send time that's at least MISSED_GRACE_HOURS old
 * has no completed send. Days are scheduled days (scheduledDayInTimeZone),
 * the same rule claim_daily_check and isDailyUpdateDue use, so a 23:45
 * send that completed after midnight still counts for its own day.
 */
export function findMissedDailySends(rows: DueRow[], now: Date = new Date()): string[] {
  const settled = new Date(now.getTime() - MISSED_GRACE_HOURS * HOUR_MS);
  return rows
    .filter((row) => {
      if (!row.daily_completed_at) {
        return new Date(row.created_at).getTime() <= now.getTime() - NEW_REPORT_GRACE_HOURS * HOUR_MS;
      }
      const timeZone = row.daily_update_timezone ?? "";
      const expected = scheduledDayInTimeZone(settled, timeZone, row.daily_update_time);
      const served = scheduledDayInTimeZone(new Date(row.daily_completed_at), timeZone, row.daily_update_time);
      if (!expected || !served) return false;
      return served < expected;
    })
    .map((row) => row.id);
}

/**
 * Daily check (separate cron): due reports that missed their last send
 * (findMissedDailySends). Logs `"alert":"daily_send_missed"` when there are
 * any. Also sweeps push subscriptions whose sign-in session has ended.
 */
export async function runDailyHealthCheck(supabase: SupabaseClient, now: Date = new Date()): Promise<void> {
  const COLUMNS = "id, created_at, daily_completed_at, daily_update_time, daily_update_timezone";
  const [owners, recipients] = await Promise.all([
    supabase.from("reports_due_daily").select(COLUMNS),
    supabase.from("report_shares_due_daily").select(`${COLUMNS}, user_id`),
  ]);
  const error = owners.error ?? recipients.error;
  // A recipient who has never had a send may have only just turned daily
  // updates on (created_at is when the report was shared), so only their
  // later days count.
  const recipientRows = ((recipients.data ?? []) as Array<DueRow & { user_id: string }>)
    .filter((row) => row.daily_completed_at !== null)
    .map((row) => ({ ...row, id: `${row.id}/${row.user_id}` }));
  const data = [...((owners.data ?? []) as DueRow[]), ...recipientRows];
  if (error) {
    console.error(JSON.stringify({ alert: "daily_send_check_failed", code: error.code ?? "unknown" }));
  } else {
    const missed = findMissedDailySends(data, now);
    if (missed.length > 0) {
      console.error(JSON.stringify({ alert: "daily_send_missed", count: missed.length, reportIds: missed.slice(0, 50) }));
    } else {
      console.log(JSON.stringify({ event: "daily_send_check", due: data.length, missed: 0 }));
    }
  }

  const { data: pruned, error: pruneError } = await supabase.rpc("prune_push_subscriptions", { p_user_id: null });
  if (pruneError) {
    console.error(JSON.stringify({ alert: "push_prune_failed", code: pruneError.code ?? "unknown" }));
  } else if (typeof pruned === "number" && pruned > 0) {
    console.log(JSON.stringify({ event: "push_pruned", count: pruned }));
  }
}
