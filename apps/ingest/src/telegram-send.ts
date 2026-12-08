import { TelegramClient } from "@redports/core";
import type { Env } from "./env";

export type TelegramSendResult =
  | { status: "ok"; messageId: number | null }
  | { status: "retryable" | "failed"; error: string };

export type TelegramSender = (chatId: number, text: string) => Promise<TelegramSendResult>;

/** 429, 5xx and network errors are worth retrying; 400/403 (bot blocked, chat gone) are not. */
export function createTelegramSender(env: Pick<Env, "TELEGRAM_BOT_TOKEN">): TelegramSender {
  const client = new TelegramClient({ botToken: env.TELEGRAM_BOT_TOKEN });
  return async (chatId, text) => {
    const result = await client.sendMessage(chatId, text);
    if (result.ok) return { status: "ok", messageId: result.messageId ?? null };
    const code = result.error.code;
    const retryable = code === undefined || code === 429 || code >= 500;
    return { status: retryable ? "retryable" : "failed", error: result.error.description };
  };
}
