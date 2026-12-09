import {
  buildBroadcastEmail,
  buildBroadcastPushPayload,
  TelegramClient,
  isRetryableBroadcastError,
  isRetryableEmailError,
  noReplyEmailFrom,
} from "@redports/core";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Env, BroadcastDeliveryMessage } from "./env";
import { sendToUserDevices, type PushFanOutResult, type PushSender } from "./push-fanout";

const MAX_ATTEMPTS = 3;

interface DeliveryRow {
  id: string;
  broadcast_id: string;
  user_id: string;
  /** Typed loosely: anything other than telegram, push or email is closed out below. */
  channel: string;
  status: "queued" | "sent" | "failed" | "skipped";
  attempts: number;
  broadcasts: {
    title: string;
    message: string;
    email_kind: string | null;
  } | null;
  profiles: {
    telegram_chat_id: number | null;
    email: string | null;
    broadcast_emails: boolean | null;
    email_unsubscribe_token: string | null;
  } | null;
}

async function loadDelivery(
  supabase: SupabaseClient,
  deliveryId: string,
): Promise<DeliveryRow | null> {
  const { data, error } = await supabase
    .from("broadcast_deliveries")
    .select(
      "id, broadcast_id, user_id, channel, status, attempts, broadcasts(title, message, email_kind), profiles(telegram_chat_id, email, broadcast_emails, email_unsubscribe_token)",
    )
    .eq("id", deliveryId)
    .maybeSingle();

  if (error) {
    console.error(`Broadcast delivery load failed (${error.code ?? "unknown"}).`);
    return null;
  }

  return data as DeliveryRow | null;
}

async function markDelivery(
  supabase: SupabaseClient,
  deliveryId: string,
  update: {
    status: "queued" | "sent" | "failed" | "skipped";
    providerMessageId?: string | null;
    error?: string | null;
    attempts: number;
  },
): Promise<void> {
  await supabase
    .from("broadcast_deliveries")
    .update({
      status: update.status,
      provider_message_id: update.providerMessageId ?? null,
      error: update.error ?? null,
      attempts: update.attempts,
      updated_at: new Date().toISOString(),
    })
    .eq("id", deliveryId);
}

async function logSystemMessage(
  supabase: SupabaseClient,
  delivery: DeliveryRow,
  summary: string,
  metadata: Record<string, unknown>,
): Promise<void> {
  await supabase.from("message_log").insert({
    user_id: delivery.user_id,
    direction: "system",
    channel: delivery.channel,
    summary: summary.slice(0, 500),
    metadata,
  });
}

async function refreshBroadcastCounts(supabase: SupabaseClient, broadcastId: string): Promise<void> {
  const { data: deliveries, error } = await supabase
    .from("broadcast_deliveries")
    .select("status")
    .eq("broadcast_id", broadcastId);

  if (error) return;

  const sentCount = deliveries?.filter((row) => row.status === "sent").length ?? 0;
  const failedCount = deliveries?.filter((row) => row.status === "failed").length ?? 0;
  const skippedCount = deliveries?.filter((row) => row.status === "skipped").length ?? 0;
  const pendingCount = deliveries?.filter((row) => row.status === "queued").length ?? 0;

  await supabase
    .from("broadcasts")
    .update({
      sent_count: sentCount,
      failed_count: failedCount,
      skipped_count: skippedCount,
      status: pendingCount > 0 ? "sending" : "completed",
      completed_at: pendingCount === 0 ? new Date().toISOString() : null,
    })
    .eq("id", broadcastId);
}

export async function processBroadcastDelivery(
  supabase: SupabaseClient,
  env: Env,
  deliveryId: string,
  deps: { sendPush?: PushSender } = {},
): Promise<"ack" | "retry"> {
  const delivery = await loadDelivery(supabase, deliveryId);
  if (!delivery) return "ack";
  if (delivery.status !== "queued") return "ack";

  const broadcast = Array.isArray(delivery.broadcasts)
    ? delivery.broadcasts[0]
    : delivery.broadcasts;
  const profile = Array.isArray(delivery.profiles) ? delivery.profiles[0] : delivery.profiles;

  if (!broadcast) {
    await markDelivery(supabase, delivery.id, {
      status: "failed",
      error: "Broadcast not found",
      attempts: delivery.attempts + 1,
    });
    await refreshBroadcastCounts(supabase, delivery.broadcast_id);
    return "ack";
  }

  const attempts = delivery.attempts + 1;
  const body = `**${broadcast.title}**\n\n${broadcast.message}`;

  if (delivery.channel === "telegram") {
    const chatId = profile?.telegram_chat_id;
    if (!chatId) {
      await markDelivery(supabase, delivery.id, {
        status: "skipped",
        error: "Telegram not linked",
        attempts,
      });
      await refreshBroadcastCounts(supabase, delivery.broadcast_id);
      return "ack";
    }

    const telegram = new TelegramClient({ botToken: env.TELEGRAM_BOT_TOKEN });
    const result = await telegram.sendMessage(chatId, body);
    if (result.ok) {
      await markDelivery(supabase, delivery.id, {
        status: "sent",
        providerMessageId: result.messageId ? String(result.messageId) : null,
        attempts,
      });
      await logSystemMessage(supabase, delivery, broadcast.message, {
        kind: "admin_broadcast",
        broadcastId: delivery.broadcast_id,
        deliveryId: delivery.id,
        channel: "telegram",
      });
      await refreshBroadcastCounts(supabase, delivery.broadcast_id);
      return "ack";
    }

    const errorMessage = result.error.description;
    await markDelivery(supabase, delivery.id, {
      status: attempts >= MAX_ATTEMPTS ? "failed" : "queued",
      error: errorMessage,
      attempts,
    });
    await refreshBroadcastCounts(supabase, delivery.broadcast_id);
    return isRetryableBroadcastError(errorMessage) && attempts < MAX_ATTEMPTS ? "retry" : "ack";
  }

  if (delivery.channel === "push") {
    let result: PushFanOutResult;
    try {
      result = await sendToUserDevices(
        supabase,
        env,
        delivery.user_id,
        buildBroadcastPushPayload({
          siteUrl: env.SITE_URL,
          userId: delivery.user_id,
          broadcastId: delivery.broadcast_id,
          title: broadcast.title,
          message: broadcast.message,
        }),
        { send: deps.sendPush, label: `Broadcast delivery ${delivery.id}` },
      );
    } catch (err) {
      // E.g. a VAPID key that won't load. Nothing was pushed: count the
      // attempt and retry like an unavailable push service, so it can't
      // loop forever without the attempt being recorded.
      console.error(`Broadcast delivery ${delivery.id}: push send threw (${err instanceof Error ? err.name : "unknown"}).`);
      result = { status: "retryable", sent: 0, failed: 0, gone: 0 };
    }

    if (result.status === "ok") {
      await markDelivery(supabase, delivery.id, { status: "sent", attempts });
      await logSystemMessage(supabase, delivery, broadcast.message, {
        kind: "admin_broadcast",
        broadcastId: delivery.broadcast_id,
        deliveryId: delivery.id,
        channel: "push",
        devices: { sent: result.sent, failed: result.failed, gone: result.gone },
      });
      await refreshBroadcastCounts(supabase, delivery.broadcast_id);
      return "ack";
    }

    if (result.status === "none") {
      await markDelivery(supabase, delivery.id, { status: "skipped", error: "No push devices", attempts });
      await refreshBroadcastCounts(supabase, delivery.broadcast_id);
      return "ack";
    }

    const retry = result.status === "retryable" && attempts < MAX_ATTEMPTS;
    await markDelivery(supabase, delivery.id, {
      status: retry ? "queued" : "failed",
      error: result.status === "retryable" ? "Push services unavailable" : "Push rejected by every device",
      attempts,
    });
    await refreshBroadcastCounts(supabase, delivery.broadcast_id);
    return retry ? "retry" : "ack";
  }

  if (delivery.channel === "email") {
    // Anything but an explicit service notice is treated as feature news.
    const kind = broadcast.email_kind === "service" ? "service" : "feature";
    // Checked again here: the setting may have changed since it was queued.
    if (kind === "feature" && profile?.broadcast_emails === false) {
      await markDelivery(supabase, delivery.id, { status: "skipped", error: "Feature emails turned off", attempts });
      await refreshBroadcastCounts(supabase, delivery.broadcast_id);
      return "ack";
    }
    const to = profile?.email?.trim();
    if (!to || (kind === "feature" && !profile?.email_unsubscribe_token)) {
      await markDelivery(supabase, delivery.id, { status: "skipped", error: "No email address", attempts });
      await refreshBroadcastCounts(supabase, delivery.broadcast_id);
      return "ack";
    }
    if (!env.EMAIL) {
      await markDelivery(supabase, delivery.id, { status: "failed", error: "Email sending not set up", attempts });
      await refreshBroadcastCounts(supabase, delivery.broadcast_id);
      return "ack";
    }

    const email = buildBroadcastEmail({
      title: broadcast.title,
      message: broadcast.message,
      siteUrl: env.SITE_URL,
      kind,
      unsubscribeToken: profile?.email_unsubscribe_token,
    });

    let code: string;
    try {
      const sent = await env.EMAIL.send({ from: noReplyEmailFrom(env.SITE_URL), to, ...email });
      await markDelivery(supabase, delivery.id, {
        status: "sent",
        providerMessageId: sent?.messageId ?? null,
        attempts,
      });
      await logSystemMessage(supabase, delivery, broadcast.message, {
        kind: "admin_broadcast",
        broadcastId: delivery.broadcast_id,
        deliveryId: delivery.id,
        channel: "email",
        emailKind: kind,
      });
      await refreshBroadcastCounts(supabase, delivery.broadcast_id);
      return "ack";
    } catch (err) {
      code = err && typeof err === "object" && "code" in err ? String(err.code) : "unknown";
    }

    // The code only: Email Service messages can quote the address.
    console.error(`Broadcast delivery ${delivery.id}: email send failed (${code}).`);
    const retry = isRetryableEmailError(code) && attempts < MAX_ATTEMPTS;
    await markDelivery(supabase, delivery.id, {
      status: retry ? "queued" : "failed",
      error: `Email not sent (${code})`,
      attempts,
    });
    await refreshBroadcastCounts(supabase, delivery.broadcast_id);
    return retry ? "retry" : "ack";
  }

  // Any other channel: close the row out rather than retry it forever.
  await markDelivery(supabase, delivery.id, {
    status: "skipped",
    error: "Unsupported channel",
    attempts,
  });
  await refreshBroadcastCounts(supabase, delivery.broadcast_id);
  return "ack";
}

export async function handleBroadcastQueue(
  batch: MessageBatch<BroadcastDeliveryMessage>,
  env: Env,
): Promise<void> {
  const supabase = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  for (const message of batch.messages) {
    let outcome: "ack" | "retry";
    try {
      outcome = await processBroadcastDelivery(supabase, env, message.body.deliveryId);
    } catch (err) {
      // Retry this delivery alone; a throw would retry the rest of the batch too.
      console.error(`Broadcast delivery threw (${err instanceof Error ? err.name : "unknown"}).`);
      outcome = "retry";
    }
    if (outcome === "retry") {
      message.retry();
    } else {
      message.ack();
    }
  }
}
