export type TelegramChatId = string | number;

export interface TelegramInlineKeyboardButton {
  text: string;
  callback_data: string;
}

/** Rows of Telegram inline keyboard buttons. */
export type TelegramInlineKeyboard = TelegramInlineKeyboardButton[][];

export interface TelegramApiError {
  code?: number;
  description: string;
}

export type TelegramApiResult =
  | { ok: true; messageId?: number }
  | { ok: false; error: TelegramApiError };

/**
 * The subset of Telegram message and callback updates consumed by the app.
 * Nulls make absent optional Telegram fields explicit for callers.
 */
export interface TelegramInboundUpdate {
  updateId: number;
  chatId: TelegramChatId;
  chatType: "private" | "group" | "supergroup" | "channel";
  userId: number;
  username: string | null;
  messageId: number;
  /** Message text or callback data, depending on the update kind. */
  text: string;
  callbackQueryId: string | null;
}
