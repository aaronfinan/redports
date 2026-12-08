import { afterEach, describe, expect, it, vi } from "vitest";
import {
  TelegramClient,
  parseInboundUpdate,
  toTelegramHtml,
  toTelegramRichHtml,
  verifyWebhookSecret,
} from "../src/telegram/client.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("TelegramClient", () => {
  it("sends a message with an inline keyboard", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, result: { message_id: 42 } })),
    );
    vi.stubGlobal("fetch", fetchMock);
    const client = new TelegramClient({
      botToken: "test-token",
      baseUrl: "https://telegram.test/",
    });
    const keyboard = [[{ text: "Open report", callback_data: "report:123" }]];

    const result = await client.sendMessage("-100123", "Report ready", keyboard);

    expect(result).toEqual({ ok: true, messageId: 42 });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://telegram.test/bottest-token/sendRichMessage",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: "-100123",
          rich_message: {
            html: "Report ready",
            skip_entity_detection: true,
          },
          reply_markup: { inline_keyboard: keyboard },
        }),
      },
    );
  });

  it("sends **bold** via sendRichMessage HTML and escapes user text", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, result: { message_id: 7 } })),
    );
    vi.stubGlobal("fetch", fetchMock);
    const client = new TelegramClient({ botToken: "token" });

    await client.sendMessage(1, "**Jul 3** Evening - **142** sold <live>");

    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.telegram.org/bottoken/sendRichMessage",
      expect.objectContaining({
        body: JSON.stringify({
          chat_id: 1,
          rich_message: {
            html: "<b>Jul 3</b> Evening - <b>142</b> sold &lt;live&gt;",
            skip_entity_detection: true,
          },
        }),
      }),
    );
  });

  it("materializes newlines as <br> in sendRichMessage HTML", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, result: { message_id: 9 } })),
    );
    vi.stubGlobal("fetch", fetchMock);
    const client = new TelegramClient({ botToken: "token" });

    await client.sendMessage(1, "📊 Report - Daily Update\n\nTotal Sold: **142**");

    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toMatchObject({
      rich_message: {
        html: "📊 Report - Daily Update<br><br>Total Sold: <b>142</b>",
        skip_entity_detection: true,
      },
    });
  });

  it("falls back to sendMessage HTML if sendRichMessage is unavailable", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: false,
            error_code: 404,
            description: "Not Found: method not found",
          }),
          { status: 404 },
        ),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, result: { message_id: 8 } })));
    vi.stubGlobal("fetch", fetchMock);
    const client = new TelegramClient({ botToken: "token" });

    const result = await client.sendMessage(1, "**142** sold");

    expect(result).toEqual({ ok: true, messageId: 8 });
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toMatchObject({
      text: "<b>142</b> sold",
      parse_mode: "HTML",
    });
  });

  it("keeps literal newlines in the sendMessage HTML fallback", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: false,
            error_code: 404,
            description: "Not Found: method not found",
          }),
          { status: 404 },
        ),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, result: { message_id: 10 } })));
    vi.stubGlobal("fetch", fetchMock);
    const client = new TelegramClient({ botToken: "token" });

    await client.sendMessage(1, "Daily Update\n\nTotal Sold: **142**");

    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toMatchObject({
      text: "Daily Update\n\nTotal Sold: <b>142</b>",
      parse_mode: "HTML",
    });
  });

  it("sends multiple messages sequentially", async () => {
    let activeRequests = 0;
    let maximumActiveRequests = 0;
    const fetchMock = vi.fn().mockImplementation(async () => {
      activeRequests += 1;
      maximumActiveRequests = Math.max(maximumActiveRequests, activeRequests);
      await Promise.resolve();
      activeRequests -= 1;
      return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }));
    });
    vi.stubGlobal("fetch", fetchMock);
    const client = new TelegramClient({ botToken: "token" });

    const results = await client.sendMessages(123, ["first", "second", "third"]);

    expect(results).toHaveLength(3);
    expect(maximumActiveRequests).toBe(1);
    expect(
      fetchMock.mock.calls.map((call) => JSON.parse(String(call[1]?.body)).rich_message.html),
    ).toEqual(["first", "second", "third"]);
  });

  it("answers callback queries", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ ok: true, result: true })));
    vi.stubGlobal("fetch", fetchMock);
    const client = new TelegramClient({ botToken: "token" });

    expect(await client.answerCallbackQuery("callback-1", "Done")).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.telegram.org/bottoken/answerCallbackQuery",
      expect.objectContaining({
        body: JSON.stringify({ callback_query_id: "callback-1", text: "Done" }),
      }),
    );
  });

  it("returns Telegram API errors as structured results", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            ok: false,
            error_code: 400,
            description: "Bad Request: chat not found",
          }),
          { status: 400 },
        ),
      ),
    );
    const client = new TelegramClient({ botToken: "token" });

    await expect(client.sendMessage(999, "Hello")).resolves.toEqual({
      ok: false,
      error: { code: 400, description: "Bad Request: chat not found" },
    });
  });

  it("does not throw network errors", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("connection refused")));
    const client = new TelegramClient({ botToken: "token" });

    await expect(client.sendMessage(999, "Hello")).resolves.toEqual({
      ok: false,
      error: { description: "connection refused" },
    });
  });
});

describe("toTelegramHtml", () => {
  it("bolds **markers** and escapes HTML special characters", () => {
    expect(toTelegramHtml("**Jul 3** Evening & **142** sold")).toBe(
      "<b>Jul 3</b> Evening &amp; <b>142</b> sold",
    );
  });

  it("leaves newlines intact for classic parse_mode HTML", () => {
    expect(toTelegramHtml("Title\n\nTotal Sold: **142**")).toBe("Title\n\nTotal Sold: <b>142</b>");
  });
});

describe("toTelegramRichHtml", () => {
  it("converts newlines to <br> after bold and escape", () => {
    expect(toTelegramRichHtml("Title\n\nTotal Sold: **142** & more")).toBe(
      "Title<br><br>Total Sold: <b>142</b> &amp; more",
    );
  });
});

describe("parseInboundUpdate", () => {
  it("parses /start text messages", () => {
    expect(
      parseInboundUpdate({
        update_id: 100,
        message: {
          message_id: 20,
          from: { id: 30, username: "redports_user" },
          chat: { id: -40, type: "group" },
          text: "/start payload",
        },
      }),
    ).toEqual({
      updateId: 100,
      chatId: -40,
      chatType: "group",
      userId: 30,
      username: "redports_user",
      messageId: 20,
      text: "/start payload",
      callbackQueryId: null,
    });
  });

  it("parses callback queries using callback data as text", () => {
    expect(
      parseInboundUpdate({
        update_id: 101,
        callback_query: {
          id: "callback-1",
          from: { id: 31 },
          message: {
            message_id: 21,
            chat: { id: "channel-chat", type: "channel" },
          },
          data: "report:123",
        },
      }),
    ).toEqual({
      updateId: 101,
      chatId: "channel-chat",
      chatType: "channel",
      userId: 31,
      username: null,
      messageId: 21,
      text: "report:123",
      callbackQueryId: "callback-1",
    });
  });

  it("returns null for lifecycle and unsupported updates", () => {
    expect(parseInboundUpdate({ update_id: 102, edited_message: {} })).toBeNull();
    expect(parseInboundUpdate({ update_id: 103, message: { new_chat_members: [] } })).toBeNull();
    expect(parseInboundUpdate({ update_id: 104, callback_query: { id: "no-message" } })).toBeNull();
    expect(parseInboundUpdate(null)).toBeNull();
  });
});

describe("verifyWebhookSecret", () => {
  it("accepts an exact secret and rejects mismatches", () => {
    expect(verifyWebhookSecret("telegram-secret", "telegram-secret")).toBe(true);
    expect(verifyWebhookSecret("telegram-secreu", "telegram-secret")).toBe(false);
    expect(verifyWebhookSecret("short", "telegram-secret")).toBe(false);
  });

  it("rejects missing headers and empty configured secrets", () => {
    expect(verifyWebhookSecret(null, "telegram-secret")).toBe(false);
    expect(verifyWebhookSecret(undefined, "telegram-secret")).toBe(false);
    expect(verifyWebhookSecret("", "")).toBe(false);
  });
});
