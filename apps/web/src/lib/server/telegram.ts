import { sha256Hex, TelegramClient } from "@redports/core";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AppEnv } from "./env";

/**
 * Account-level Telegram linking. Whether an account is
 * linked comes from `profiles.telegram_linked_at` alone. Reports opt in to
 * Telegram one by one (`reports.telegram_enabled`); unlinking leaves those
 * flags alone, so relinking restores delivery with no reconfiguration.
 */

const LINK_TTL_MS = 15 * 60_000;
const LINK_TOKEN_BYTES = 32;

export type TelegramLinkEnv = Pick<AppEnv, "TELEGRAM_BOT_USERNAME">;
export type UnlinkTelegramEnv = Pick<AppEnv, "TELEGRAM_BOT_TOKEN" | "PUBLIC_SITE_URL">;

export type UnlinkTelegramResult = { ok: true } | { ok: false; error: string };

export type CreateTelegramLinkResult = { ok: true; url: string } | { ok: false; error: string };

export interface TelegramLinkState {
  linked: boolean;
  username: string | null;
}

function generateBase64UrlToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(LINK_TOKEN_BYTES));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The bot's username without a leading @, or "" when it isn't configured. */
export function telegramBotUsername(env: TelegramLinkEnv): string {
  return (env.TELEGRAM_BOT_USERNAME ?? "").trim().replace(/^@/, "");
}

/** True for a deep link to this bot made by createTelegramLink. */
export function isTelegramDeepLink(env: TelegramLinkEnv, url: string): boolean {
  const username = telegramBotUsername(env);
  return Boolean(username) && url.startsWith(`https://t.me/${username}?start=`);
}

/** Reads the account's Telegram link state (through RLS: the user's own row). */
export async function getTelegramLinkState(supabase: SupabaseClient, userId: string): Promise<TelegramLinkState> {
  const { data } = await supabase
    .from("profiles")
    .select("telegram_linked_at, telegram_username")
    .eq("id", userId)
    .maybeSingle();
  return {
    linked: Boolean(data?.telegram_linked_at),
    username: (data?.telegram_username as string | null | undefined) ?? null,
  };
}

/**
 * Creates a short-lived, single-use Telegram deep link. Only the token hash
 * is persisted, and a new link replaces any previous link for the user.
 * Refuses while the account is already linked: change accounts by
 * unlinking first. The link state is read through the user's client; the
 * token is written through `admin` (service role), because users can't
 * write telegram_link_tokens (they could otherwise pick their own expiry).
 */
export async function createTelegramLink(
  supabase: SupabaseClient,
  admin: SupabaseClient,
  env: TelegramLinkEnv,
  userId: string,
): Promise<CreateTelegramLinkResult> {
  const username = telegramBotUsername(env);
  if (!username) {
    return { ok: false, error: "Telegram isn't set up on this server yet. Try again later." };
  }

  const state = await getTelegramLinkState(supabase, userId);
  if (state.linked) {
    return { ok: false, error: "Telegram is already connected." };
  }

  const token = generateBase64UrlToken();
  const tokenHash = await sha256Hex(token);
  const expiresAt = new Date(Date.now() + LINK_TTL_MS).toISOString();

  const { error: tokenError } = await admin.from("telegram_link_tokens").upsert(
    {
      user_id: userId,
      token_hash: tokenHash,
      expires_at: expiresAt,
      created_at: new Date().toISOString(),
    },
    { onConflict: "user_id" },
  );
  if (tokenError) {
    console.error(`Telegram link token save failed (${tokenError.code ?? "unknown"}).`);
    return { ok: false, error: "Couldn't create a Telegram link. Try again." };
  }

  return { ok: true, url: `https://t.me/${username}?start=${token}` };
}

/**
 * Clears the linked Telegram identity for a user. Uses the service role
 * because signed-in users can't write telegram_* profile fields under RLS.
 * Reports keep `telegram_enabled`; they show "Telegram not connected".
 */
export async function unlinkTelegramAccount(
  supabase: SupabaseClient,
  env: UnlinkTelegramEnv,
  userId: string,
): Promise<UnlinkTelegramResult> {
  const { data: profile, error: readError } = await supabase
    .from("profiles")
    .select("telegram_chat_id, telegram_linked_at")
    .eq("id", userId)
    .maybeSingle();

  if (readError) return { ok: false, error: "Couldn't check the Telegram connection. Try again." };
  if (!profile?.telegram_linked_at) {
    return { ok: false, error: "Telegram is not connected." };
  }

  const oldChatId = profile.telegram_chat_id;

  const { error: updateError } = await supabase
    .from("profiles")
    .update({
      telegram_chat_id: null,
      telegram_user_id: null,
      telegram_username: null,
      telegram_linked_at: null,
    })
    .eq("id", userId);

  if (updateError) return { ok: false, error: "Couldn't disconnect Telegram. Try again." };

  if (oldChatId != null) {
    await supabase.from("tg_conversation_state").delete().eq("chat_id", oldChatId);
  }

  await supabase.from("telegram_link_tokens").delete().eq("user_id", userId);

  if (oldChatId != null) {
    const notice =
      `This Telegram account is no longer linked to Redports. ` +
      `Updates will stop here until you connect Telegram again at ${env.PUBLIC_SITE_URL}/dashboard/account.`;
    try {
      await new TelegramClient({ botToken: env.TELEGRAM_BOT_TOKEN }).sendMessage(oldChatId, notice);
    } catch (error) {
      console.warn(`Couldn't notify the old Telegram chat after unlink (${error instanceof Error ? error.name : "unknown"}).`);
    }
  }

  return { ok: true };
}
