import type {
  TelegramApiResult,
  TelegramChatId,
  TelegramInboundUpdate,
  TelegramInlineKeyboard,
} from "./types.js";

export interface TelegramClientConfig {
  botToken: string;
  baseUrl?: string;
}

interface TelegramApiResponse {
  ok?: boolean;
  result?: { message_id?: unknown };
  error_code?: unknown;
  description?: unknown;
}

/** Thin client over the Telegram Bot API. */
export class TelegramClient {
  private readonly baseUrl: string;

  constructor(private readonly config: TelegramClientConfig) {
    const apiRoot = (config.baseUrl ?? "https://api.telegram.org").replace(/\/$/, "");
    this.baseUrl = `${apiRoot}/bot${config.botToken}`;
  }

  async sendMessage(
    chatId: TelegramChatId,
    text: string,
    inlineKeyboard?: TelegramInlineKeyboard,
  ): Promise<TelegramApiResult> {
    const keyboard = inlineKeyboard
      ? { reply_markup: { inline_keyboard: inlineKeyboard } }
      : {};
    const html = toTelegramHtml(text);

    // Bot API 10.1+ Rich Messages. Classic sendMessage Markdown treats *bold*
    // as one asterisk; **bold** is only native in sendRichMessage markdown/html.
    // Rich HTML also collapses literal newlines, so those become <br> here.
    const rich = await this.post("sendRichMessage", {
      chat_id: chatId,
      rich_message: {
        html: toTelegramRichHtml(text),
        skip_entity_detection: true,
      },
      ...keyboard,
    });
    if (rich.ok || !isUnknownMethod(rich)) return rich;

    // Classic parse_mode=HTML honors \n and does not accept <br>.
    return this.post("sendMessage", {
      chat_id: chatId,
      text: html,
      parse_mode: "HTML",
      ...keyboard,
    });
  }

  /** Sends messages one at a time, preserving their order. */
  async sendMessages(chatId: TelegramChatId, messages: string[]): Promise<TelegramApiResult[]> {
    const results: TelegramApiResult[] = [];
    for (const message of messages) {
      results.push(await this.sendMessage(chatId, message));
    }
    return results;
  }

  async answerCallbackQuery(callbackQueryId: string, text?: string): Promise<TelegramApiResult> {
    return this.post("answerCallbackQuery", {
      callback_query_id: callbackQueryId,
      ...(text !== undefined ? { text } : {}),
    });
  }

  /** Sets the bot's profile photo. The photo must be up to 10 MB, in JPEG format. */
  async setMyProfilePhoto(photo: File | Blob | ArrayBuffer | Uint8Array): Promise<TelegramApiResult> {
    return this.postWithFile("setMyProfilePhoto", { photo });
  }

  /** Gets the bot's current profile photos. */
  async getMyProfilePhotos(): Promise<TelegramApiResult> {
    return this.post("getMyProfilePhotos", {});
  }

  /** Deletes the bot's profile photo. */
  async deleteMyProfilePhoto(): Promise<TelegramApiResult> {
    return this.post("deleteMyProfilePhoto", {});
  }

  private async post(
    method: string,
    payload: Record<string, unknown>,
  ): Promise<TelegramApiResult> {
    try {
      const response = await fetch(`${this.baseUrl}/${method}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await response.json().catch(() => null)) as TelegramApiResponse | null;

      if (!response.ok || json?.ok !== true) {
        return {
          ok: false,
          error: {
            ...(typeof json?.error_code === "number" ? { code: json.error_code } : {}),
            description:
              typeof json?.description === "string"
                ? json.description
                : `HTTP ${response.status}`,
          },
        };
      }

      const messageId = json.result?.message_id;
      return {
        ok: true,
        ...(typeof messageId === "number" ? { messageId } : {}),
      };
    } catch (error) {
      return {
        ok: false,
        error: {
          description: error instanceof Error ? error.message : "Telegram request failed",
        },
      };
    }
  }

  private async postWithFile(
    method: string,
    payload: Record<string, unknown>,
  ): Promise<TelegramApiResult> {
    try {
      const formData = new FormData();
      
      for (const [key, value] of Object.entries(payload)) {
        if (value instanceof File || value instanceof Blob) {
          formData.append(key, value);
        } else if (value instanceof ArrayBuffer) {
          formData.append(key, new Blob([value]), "photo.jpg");
        } else if (value instanceof Uint8Array) {
          formData.append(key, new Blob([value as any]), "photo.jpg");
        } else {
          formData.append(key, String(value));
        }
      }

      const response = await fetch(`${this.baseUrl}/${method}`, {
        method: "POST",
        body: formData,
      });
      const json = (await response.json().catch(() => null)) as TelegramApiResponse | null;

      if (!response.ok || json?.ok !== true) {
        return {
          ok: false,
          error: {
            ...(typeof json?.error_code === "number" ? { code: json.error_code } : {}),
            description:
              typeof json?.description === "string"
                ? json.description
                : `HTTP ${response.status}`,
          },
        };
      }

      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        error: {
          description: error instanceof Error ? error.message : "Telegram request failed",
        },
      };
    }
  }
}

/**
 * Parses text messages and callback queries. Telegram lifecycle updates and
 * unsupported message kinds return null and can be acknowledged safely.
 */
export function parseInboundUpdate(payload: unknown): TelegramInboundUpdate | null {
  if (!isRecord(payload) || !isNumber(payload.update_id)) return null;

  if (isRecord(payload.message)) {
    const message = payload.message;
    if (
      !isNumber(message.message_id) ||
      typeof message.text !== "string" ||
      !isRecord(message.chat) ||
      !isChatId(message.chat.id) ||
      !isChatType(message.chat.type) ||
      !isRecord(message.from) ||
      !isNumber(message.from.id)
    ) {
      return null;
    }

    return {
      updateId: payload.update_id,
      chatId: message.chat.id,
      chatType: message.chat.type,
      userId: message.from.id,
      username: typeof message.from.username === "string" ? message.from.username : null,
      messageId: message.message_id,
      text: message.text,
      callbackQueryId: null,
    };
  }

  if (isRecord(payload.callback_query)) {
    const callback = payload.callback_query;
    if (
      typeof callback.id !== "string" ||
      typeof callback.data !== "string" ||
      !isRecord(callback.from) ||
      !isNumber(callback.from.id) ||
      !isRecord(callback.message) ||
      !isNumber(callback.message.message_id) ||
      !isRecord(callback.message.chat) ||
      !isChatId(callback.message.chat.id) ||
      !isChatType(callback.message.chat.type)
    ) {
      return null;
    }

    return {
      updateId: payload.update_id,
      chatId: callback.message.chat.id,
      chatType: callback.message.chat.type,
      userId: callback.from.id,
      username: typeof callback.from.username === "string" ? callback.from.username : null,
      messageId: callback.message.message_id,
      text: callback.data,
      callbackQueryId: callback.id,
    };
  }

  return null;
}

/**
 * Compares Telegram's X-Telegram-Bot-Api-Secret-Token header without
 * data-dependent early exits.
 */
export function verifyWebhookSecret(
  header: string | null | undefined,
  expected: string,
): boolean {
  const actual = header ?? "";
  const length = Math.max(actual.length, expected.length);
  let difference = actual.length ^ expected.length;

  for (let index = 0; index < length; index++) {
    difference |= (actual.charCodeAt(index) || 0) ^ (expected.charCodeAt(index) || 0);
  }

  return header != null && expected.length > 0 && difference === 0;
}

/**
 * Telegram does not treat `**bold**` as markup in sendMessage. Convert shared
 * report markers to HTML `<b>` after escaping. Newlines stay as `\n` because
 * classic parse_mode=HTML honors them and rejects `<br>`.
 */
export function toTelegramHtml(text: string): string {
  return escapeHtml(text).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
}

/**
 * sendRichMessage parses structured HTML, so a literal `\n` is insignificant
 * whitespace. Materialize each line break as `<br>` after the shared escape
 * and bold conversion.
 */
export function toTelegramRichHtml(text: string): string {
  return toTelegramHtml(text).replace(/\r\n|\n|\r/g, "<br>");
}

function isUnknownMethod(result: TelegramApiResult): boolean {
  if (result.ok) return false;
  const description = result.error.description.toLowerCase();
  return result.error.code === 404 || description.includes("method not found");
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value);
}

function isChatId(value: unknown): value is TelegramChatId {
  return typeof value === "string" || isNumber(value);
}

function isChatType(value: unknown): value is TelegramInboundUpdate["chatType"] {
  return value === "private" || value === "group" || value === "supergroup" || value === "channel";
}
