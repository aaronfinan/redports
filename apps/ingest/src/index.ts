import { isDailyUpdateDue } from "@redports/core";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { BroadcastDeliveryMessage, Env, PushSendMessage, ReportCheckMessage } from "./env";
import { handleDeadLetterBatch, runDailyHealthCheck } from "./monitoring";
import { handleBroadcastQueue } from "./process-broadcast";
import { processPushSend } from "./process-push-send";
import { loadCurrencyOverrides, processReport } from "./process-report";

interface DueReportRow {
  id: string;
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

    const { data: reports, error } = await supabase
      .from("reports_due_daily")
      .select("id, daily_update_time, daily_update_timezone, last_daily_check_at, daily_next_attempt_at");
    if (error) {
      console.error(`Failed to load reports_due_daily (${error.code ?? "unknown"}).`);
      return;
    }

    const now = new Date();
    const due = (reports ?? []).filter((row) => {
      const report = row as DueReportRow;
      return isDailyUpdateDue({
        dailyUpdateTime: report.daily_update_time,
        dailyUpdateTimeZone: report.daily_update_timezone,
        lastDailyCheckAt: report.last_daily_check_at,
        nextAttemptAt: report.daily_next_attempt_at,
        now,
      });
    });

    const messages: MessageSendRequest<ReportCheckMessage>[] = due.map((row) => ({
      body: { reportId: (row as DueReportRow).id },
    }));

    console.log(`Enqueuing ${messages.length} report check(s) due this interval.`);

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
      const outcome = await processReport(supabase, env, currencyOverrides, message.body.reportId);

      switch (outcome.kind) {
        case "sent":
          console.log(`Report ${outcome.reportId}: sent daily update.`);
          message.ack();
          break;
        case "partial":
          console.warn(`Report ${outcome.reportId}: partly sent (${outcome.reason}).`);
          message.ack();
          break;
        case "unchanged":
          console.log(`Report ${outcome.reportId}: no change, skipped send.`);
          message.ack();
          break;
        case "skipped":
          console.log(`Report ${outcome.reportId}: skipped (${outcome.reason}).`);
          message.ack();
          break;
        case "deferred":
          // defer_daily_check set when it may be tried again; the cron picks it up then.
          console.warn(`Report ${outcome.reportId}: deferred - ${outcome.reason}`);
          message.ack();
          break;
        case "permanent_error":
          console.error(`Report ${outcome.reportId}: permanent error - ${outcome.reason}`);
          message.ack();
          break;
        case "retryable_error":
          console.error(`Report ${outcome.reportId}: retryable error - ${outcome.reason}`);
          // The claim was released; give Red61 or the push service a moment.
          message.retry({ delaySeconds: 120 });
          break;
      }
    }
  },
} satisfies ExportedHandler<Env, QueueBody>;
