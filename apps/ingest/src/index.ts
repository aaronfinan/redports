import { isDailyUpdateDue } from "@redports/core";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { BroadcastDeliveryMessage, Env, PushSendMessage, ReportCheckMessage } from "./env";
import { handleDeadLetterBatch, runDailyHealthCheck } from "./monitoring";
import { handleBroadcastQueue } from "./process-broadcast";
import { processPushSend } from "./process-push-send";
import { dailyGroupFromMessage, loadCurrencyOverrides, processReportGroup, targetLabel } from "./process-report";

interface DueReportRow {
  id: string;
  /** Recipients' rows (report_shares_due_daily) only. */
  user_id?: string;
  daily_update_time: string;
  daily_update_timezone: string;
  last_daily_check_at: string | null;
  daily_next_attempt_at: string | null;
}

const QUEUE_SEND_BATCH_SIZE = 100;
/** Matches the daily cron in wrangler.jsonc. */
export const HEALTH_CHECK_CRON = "41 9 * * *";

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

function serviceClient(env: Env): SupabaseClient {
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

type QueueBody = ReportCheckMessage | BroadcastDeliveryMessage | PushSendMessage;

export default {
  /**
   * Every 15 minutes (see wrangler.jsonc): enqueue reports whose local send
   * time has been reached and that haven't been checked today. The day
   * claim in processReport is what guarantees one send per day; this is a
   * cheap pre-filter. Once a day, the health check runs instead.
   */
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const supabase = serviceClient(env);

    if (controller.cron === HEALTH_CHECK_CRON) {
      await runDailyHealthCheck(supabase);
      return;
    }

    const DUE_COLUMNS = "id, daily_update_time, daily_update_timezone, last_daily_check_at, daily_next_attempt_at";
    const [owners, recipients] = await Promise.all([
      supabase.from("reports_due_daily").select(DUE_COLUMNS),
      supabase.from("report_shares_due_daily").select(`${DUE_COLUMNS}, user_id`),
    ]);
    if (owners.error) {
      console.error(`Failed to load reports_due_daily (${owners.error.code ?? "unknown"}).`);
    }
    if (recipients.error) {
      // Owners' sends go ahead either way.
      console.error(`Failed to load report_shares_due_daily (${recipients.error.code ?? "unknown"}).`);
    }
    if (owners.error && recipients.error) return;

    const now = new Date();
    const rows = [
      ...((owners.data ?? []) as DueReportRow[]),
      ...((recipients.data ?? []) as DueReportRow[]).filter((row) => typeof row.user_id === "string"),
    ];
    const due = rows.filter((report) => {
      return isDailyUpdateDue({
        dailyUpdateTime: report.daily_update_time,
        dailyUpdateTimeZone: report.daily_update_timezone,
        lastDailyCheckAt: report.last_daily_check_at,
        nextAttemptAt: report.daily_next_attempt_at,
        now,
      });
    });

    // One message per report, so everyone due for it shares one Red61 fetch.
    const groups = new Map<string, { reportId: string; owner: boolean; recipientIds: string[] }>();
    for (const row of due) {
      const group = groups.get(row.id) ?? { reportId: row.id, owner: false, recipientIds: [] };
      if (row.user_id) group.recipientIds.push(row.user_id);
      else group.owner = true;
      groups.set(row.id, group);
    }
    const messages: MessageSendRequest<ReportCheckMessage>[] = [...groups.values()].map((body) => ({ body }));

    console.log(`Enqueuing ${messages.length} report check(s) due this interval (${due.length} daily update(s)).`);

    for (const batch of chunk(messages, QUEUE_SEND_BATCH_SIZE)) {
      ctx.waitUntil(env.REPORT_QUEUE.sendBatch(batch));
    }
  },

  /** Queue consumers: daily report checks, broadcasts, push sends, and the dead-letter queues. */
  async queue(batch: MessageBatch<QueueBody>, env: Env): Promise<void> {
    if (batch.queue.endsWith("-dlq")) {
      handleDeadLetterBatch(batch as MessageBatch<unknown>);
      return;
    }

    if (batch.queue.startsWith("redports-broadcasts")) {
      await handleBroadcastQueue(batch as MessageBatch<BroadcastDeliveryMessage>, env);
      return;
    }

    const supabase = serviceClient(env);
    const currencyOverrides = await loadCurrencyOverrides(supabase);

    if (batch.queue.startsWith("redports-push-sends")) {
      for (const message of batch.messages) {
        let outcome: "ack" | "retry";
        try {
          outcome = await processPushSend(supabase, env, currencyOverrides, message.body);
        } catch (err) {
          // Unexpected (processPushSend handles its own send errors): retry
          // this message alone rather than failing the rest of the batch.
          console.error(`Push send threw (${err instanceof Error ? err.name : "unknown"}).`);
          outcome = "retry";
        }
        if (outcome === "retry") message.retry({ delaySeconds: 30 });
        else message.ack();
      }
      return;
    }

    for (const message of (batch as MessageBatch<ReportCheckMessage>).messages) {
      const group = dailyGroupFromMessage(message.body);
      const results = await processReportGroup(supabase, env, currencyOverrides, group);
      let retry = false;

      for (const { target, outcome } of results) {
        const label = targetLabel(target);
        switch (outcome.kind) {
          case "sent":
            console.log(`${label}: sent daily update.`);
            break;
          case "partial":
            console.warn(`${label}: partly sent (${outcome.reason}).`);
            break;
          case "unchanged":
            console.log(`${label}: no change, skipped send.`);
            break;
          case "skipped":
            console.log(`${label}: skipped (${outcome.reason}).`);
            break;
          case "deferred":
            // The defer function set when it may be tried again; the cron picks it up then.
            console.warn(`${label}: deferred - ${outcome.reason}`);
            break;
          case "permanent_error":
            console.error(`${label}: permanent error - ${outcome.reason}`);
            break;
          case "retryable_error":
            console.error(`${label}: retryable error - ${outcome.reason}`);
            retry = true;
            break;
        }
      }

      // A released claim gets another go shortly; anyone already done skips on re-claim.
      if (retry) message.retry({ delaySeconds: 120 });
      else message.ack();
    }
  },
} satisfies ExportedHandler<Env, QueueBody>;
