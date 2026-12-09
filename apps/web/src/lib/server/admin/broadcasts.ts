import {
  routeBroadcastRecipient,
  type BroadcastAudience,
  type BroadcastChannel,
  type BroadcastEmailKind,
} from "@redports/core";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AppEnv } from "$lib/server/env";

export interface BroadcastDeliveryMessage {
  deliveryId: string;
}

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export async function createAndQueueBroadcast(
  supabase: SupabaseClient,
  env: Pick<AppEnv, "BROADCAST_QUEUE">,
  input: {
    title: string;
    message: string;
    createdBy: string;
    /** Defaults to "app": push devices, otherwise Telegram. */
    audience?: BroadcastAudience;
    /** Email broadcasts only. Defaults to "feature". */
    emailKind?: BroadcastEmailKind;
  },
): Promise<{ ok: true; broadcastId: string; queued: number; skipped: number } | { ok: false; error: string }> {
  const audience = input.audience ?? "app";
  const emailKind = audience === "email" ? (input.emailKind ?? "feature") : null;
  const title = input.title.trim();
  const message = input.message.trim();
  if (!title) return { ok: false, error: "Enter a broadcast title." };
  if (!message) return { ok: false, error: "Enter a broadcast message." };
  if (message.length > 3500) {
    return { ok: false, error: "Broadcast message is too long (max 3500 characters)." };
  }

  const { data: profiles, error: profilesError } = await supabase
    .from("profiles")
    .select("id, email, broadcast_emails, telegram_chat_id, telegram_linked_at");

  if (profilesError) {
    return { ok: false, error: profilesError.message };
  }

  // Push devices first, otherwise Telegram. Only the user IDs, and only
  // when the broadcast goes to the app.
  const withPush = new Set<string>();
  if (audience === "app") {
    const { data: pushRows, error: pushError } = await supabase.from("push_subscriptions").select("user_id");
    if (pushError) {
      return { ok: false, error: pushError.message };
    }
    for (const row of pushRows ?? []) withPush.add(row.user_id as string);
  }

  const { data: broadcast, error: broadcastError } = await supabase
    .from("broadcasts")
    .insert({
      title,
      message,
      channel: audience,
      email_kind: emailKind,
      status: "queued",
      created_by: input.createdBy,
      started_at: new Date().toISOString(),
    })
    .select("id")
    .single();

  if (broadcastError || !broadcast) {
    return { ok: false, error: broadcastError?.message ?? "Could not create broadcast." };
  }

  const deliveryRows: Array<{
    broadcast_id: string;
    user_id: string;
    channel: BroadcastChannel;
    status: "queued" | "skipped";
    error: string | null;
  }> = [];

  for (const profile of profiles ?? []) {
    const routing = routeBroadcastRecipient(
      {
        userId: profile.id,
        hasPushDevice: withPush.has(profile.id),
        telegramChatId: profile.telegram_chat_id as number | null,
        telegramLinkedAt: profile.telegram_linked_at as string | null,
        email: profile.email as string | null,
        broadcastEmails: profile.broadcast_emails as boolean,
      },
      audience,
      emailKind ?? undefined,
    );

    if (!routing.channel) {
      deliveryRows.push({
        broadcast_id: broadcast.id,
        user_id: profile.id,
        channel: audience === "email" ? "email" : "push",
        status: "skipped",
        error: routing.skipReason,
      });
      continue;
    }

    deliveryRows.push({
      broadcast_id: broadcast.id,
      user_id: profile.id,
      channel: routing.channel,
      status: "queued",
      error: null,
    });
  }

  const { data: deliveries, error: deliveryError } = await supabase
    .from("broadcast_deliveries")
    .insert(deliveryRows)
    .select("id, status");

  if (deliveryError) {
    return { ok: false, error: deliveryError.message };
  }

  const queuedDeliveries = (deliveries ?? []).filter((row) => row.status === "queued");
  const skippedCount = (deliveries ?? []).length - queuedDeliveries.length;

  for (const batch of chunk(queuedDeliveries, 100)) {
    await env.BROADCAST_QUEUE.sendBatch(
      batch.map((delivery) => ({ body: { deliveryId: delivery.id } })),
    );
  }

  await supabase
    .from("broadcasts")
    .update({
      status: "sending",
      total_recipients: deliveries?.length ?? 0,
      skipped_count: skippedCount,
    })
    .eq("id", broadcast.id);

  return {
    ok: true,
    broadcastId: broadcast.id,
    queued: queuedDeliveries.length,
    skipped: skippedCount,
  };
}

export async function listBroadcasts(supabase: SupabaseClient) {
  const { data, error } = await supabase
    .from("broadcasts")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(20);

  if (error) throw error;
  return data ?? [];
}

export async function getBroadcastDetail(supabase: SupabaseClient, broadcastId: string) {
  const [{ data: broadcast, error: broadcastError }, { data: deliveries, error: deliveryError }] =
    await Promise.all([
      supabase.from("broadcasts").select("*").eq("id", broadcastId).maybeSingle(),
      supabase
        .from("broadcast_deliveries")
        .select("id, user_id, channel, status, error, attempts, profiles(email)")
        .eq("broadcast_id", broadcastId)
        .order("created_at", { ascending: true }),
    ]);

  if (broadcastError) throw broadcastError;
  if (deliveryError) throw deliveryError;
  return { broadcast, deliveries: deliveries ?? [] };
}

export async function refreshBroadcastCounts(
  supabase: SupabaseClient,
  broadcastId: string,
): Promise<void> {
  const { data: deliveries, error } = await supabase
    .from("broadcast_deliveries")
    .select("status")
    .eq("broadcast_id", broadcastId);

  if (error) throw error;

  const sentCount = deliveries?.filter((row) => row.status === "sent").length ?? 0;
  const failedCount = deliveries?.filter((row) => row.status === "failed").length ?? 0;
  const skippedCount = deliveries?.filter((row) => row.status === "skipped").length ?? 0;
  const pendingCount = deliveries?.filter((row) => row.status === "queued").length ?? 0;

  const status =
    pendingCount > 0 ? "sending" : failedCount > 0 ? "completed" : "completed";

  await supabase
    .from("broadcasts")
    .update({
      sent_count: sentCount,
      failed_count: failedCount,
      skipped_count: skippedCount,
      status,
      completed_at: pendingCount === 0 ? new Date().toISOString() : null,
    })
    .eq("id", broadcastId);
}
