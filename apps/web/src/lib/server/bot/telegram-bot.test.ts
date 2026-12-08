import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSupabaseStub, type StubCall, type StubResult } from "../testing/supabase-stub";

const sendMessage = vi.fn(async () => ({}));
const answerCallbackQuery = vi.fn(async () => ({}));

vi.mock("@redports/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@redports/core")>();
  class TelegramClient {
    sendMessage = sendMessage;
    answerCallbackQuery = answerCallbackQuery;
  }
  return { ...actual, TelegramClient };
});

const { handleTelegramUpdate, loadUserReports, unlinkedChatMessage } = await import("./telegram-bot");

const env = { TELEGRAM_BOT_TOKEN: "token", CRED_ENCRYPTION_KEY: "key", PUBLIC_SITE_URL: "https://redports.app" };

function update(text: string, overrides: Record<string, unknown> = {}) {
  return {
    updateId: 1001,
    messageId: 7,
    callbackQueryId: null,
    userId: 555,
    chatId: 555,
    chatType: "private",
    username: "boxoffice",
    text,
    ...overrides,
  } as Parameters<typeof handleTelegramUpdate>[2];
}

beforeEach(() => {
  sendMessage.mockClear();
  answerCallbackQuery.mockClear();
});

describe("handleTelegramUpdate", () => {
  it("logs inbound messages as 'inbound', never with the user's text", async () => {
    const db = createSupabaseStub((call: StubCall): StubResult | undefined => {
      if (call.table === "message_log" && call.op === "insert") return { data: { id: "log-1" }, error: null };
      return undefined;
    });
    await handleTelegramUpdate(db.client, env, update("my secret sales question"));

    const insert = db.calls.find((call) => call.table === "message_log" && call.op === "insert");
    expect(insert?.values).toMatchObject({ direction: "inbound", channel: "telegram", summary: "inbound" });
    expect(JSON.stringify(insert?.values)).not.toContain("secret sales");
    expect((insert?.values as { metadata: Record<string, unknown> }).metadata.telegram_update_id).toBe("1001");
  });

  it("skips an update it has already seen", async () => {
    const db = createSupabaseStub((call: StubCall): StubResult | undefined => {
      if (call.table === "message_log" && call.op === "select") return { data: { id: "seen" }, error: null };
      return undefined;
    });
    await handleTelegramUpdate(db.client, env, update("reports"));
    expect(db.calls.some((call) => call.op === "insert")).toBe(false);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("points an unlinked chat at the site", async () => {
    const db = createSupabaseStub((call: StubCall): StubResult | undefined => {
      if (call.table === "message_log" && call.op === "insert") return { data: { id: "log-1" }, error: null };
      return undefined;
    });
    await handleTelegramUpdate(db.client, env, update("reports"));
    expect(sendMessage).toHaveBeenCalledWith(555, unlinkedChatMessage(env.PUBLIC_SITE_URL));
    expect(unlinkedChatMessage(env.PUBLIC_SITE_URL)).toBe(
      "Sign in at redports.app and turn on Telegram for a report to link this chat.",
    );
  });

  it("links with a /start token without touching delivery_channel", async () => {
    const db = createSupabaseStub((call: StubCall): StubResult | undefined => {
      if (call.table === "message_log" && call.op === "insert") return { data: { id: "log-1" }, error: null };
      if (call.table === "telegram_link_tokens" && call.op === "select") {
        return { data: { user_id: "user-1", expires_at: "2999-01-01T00:00:00Z" }, error: null };
      }
      if (call.table === "telegram_link_tokens" && call.op === "delete") return { data: { user_id: "user-1" }, error: null };
      if (call.table === "profiles" && call.op === "select") return { data: [], error: null };
      if (call.table === "reports") return { data: [], error: null };
      return undefined;
    });
    await handleTelegramUpdate(db.client, env, update("/start abcdefABCDEF123456"));

    const link = db.calls.find((call) => call.table === "profiles" && call.op === "update");
    expect(link?.values).toMatchObject({ telegram_chat_id: 555, telegram_user_id: 555, telegram_username: "boxoffice" });
    expect(link?.values).not.toHaveProperty("delivery_channel");
    for (const call of db.calls) {
      expect(JSON.stringify(call.values ?? {})).not.toContain("delivery_channel");
    }
  });
});

describe("loadUserReports", () => {
  it("only returns reports with Telegram turned on", async () => {
    const db = createSupabaseStub(() => ({ data: [], error: null }));
    await loadUserReports(db.client, "user-1");
    const select = db.calls.find((call) => call.table === "reports");
    expect(select?.filters).toEqual(
      expect.arrayContaining([
        ["user_id", "user-1"],
        ["telegram_enabled", true],
        ["is_active", true],
      ]),
    );
  });
});
