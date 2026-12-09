import type { SupabaseClient } from "@supabase/supabase-js";
import { checkSameOriginJson, readJsonObject } from "$lib/server/api-guard";
import { channelReadyForReport } from "$lib/server/delivery";
import type { PushQueue } from "$lib/server/push";
import { createTelegramLink, getTelegramLinkState, type TelegramLinkEnv } from "$lib/server/telegram";

/**
 * JSON routes behind TelegramLinkPanel and the Delivery card:
 * - POST /api/telegram/link    → `{ url }`, a fresh single-use deep link
 * - POST /api/telegram/status  → `{ linked, username }`
 * - POST /api/reports/:id/channel-ready `{ channel }` → `{ queued }`
 * Each checks its own auth, same-origin and JSON.
 */

const HEADERS = { "Cache-Control": "no-store, private", "Content-Type": "application/json" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function json(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), { status, headers: HEADERS });
}

interface BaseContext {
  request: Request;
  userId: string | null;
  userClient: SupabaseClient;
}

async function preflight(context: BaseContext): Promise<{ error: Response } | { body: Record<string, unknown>; userId: string }> {
  const guard = checkSameOriginJson(context.request);
  if (guard) return { error: json(guard.status, { error: guard.message }) };
  if (!context.userId) return { error: json(401, { error: "Sign in again to continue." }) };
  const body = await readJsonObject(context.request);
  if (!body) return { error: json(400, { error: "Send a JSON object." }) };
  return { body, userId: context.userId };
}

export async function handleTelegramLink(
  context: BaseContext & { env: TelegramLinkEnv; getAdmin: () => SupabaseClient },
): Promise<Response> {
  const pre = await preflight(context);
  if ("error" in pre) return pre.error;
  const result = await createTelegramLink(context.userClient, context.getAdmin(), context.env, pre.userId);
  if (!result.ok) {
    const state = await getTelegramLinkState(context.userClient, pre.userId);
    if (state.linked) return json(200, { linked: true, username: state.username });
    return json(502, { error: result.error });
  }
  return json(200, { linked: false, url: result.url });
}

export async function handleTelegramStatus(context: BaseContext): Promise<Response> {
  const pre = await preflight(context);
  if ("error" in pre) return pre.error;
  const state = await getTelegramLinkState(context.userClient, pre.userId);
  return json(200, { linked: state.linked, username: state.username });
}

export async function handleChannelReady(
  context: BaseContext & { reportId: string; queue: PushQueue | undefined; getAdmin: () => SupabaseClient },
): Promise<Response> {
  const pre = await preflight(context);
  if ("error" in pre) return pre.error;
  if (!UUID.test(context.reportId)) return json(404, { error: "Report not found." });
  const channel = pre.body.channel;
  if (channel !== "push" && channel !== "telegram") return json(400, { error: "Unknown channel." });
  const result = await channelReadyForReport(
    {
      userClient: context.userClient,
      admin: context.getAdmin(),
      queue: context.queue,
      userId: pre.userId,
      reportId: context.reportId,
    },
    channel,
  );
  if (!result.ok) return json(result.status, { error: result.error });
  return json(200, { queued: result.queued });
}
