import { describe, expect, it, vi } from "vitest";
import { createSupabaseStub, type StubCall, type StubResult } from "./testing/supabase-stub";

vi.mock("@redports/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@redports/core")>();
  class TelegramClient {
    sendMessage = vi.fn(async () => ({}));
  }
  return { ...actual, TelegramClient };
});

const { createTelegramLink, getTelegramLinkState, unlinkTelegramAccount } = await import("./telegram");
const { handleChannelReady, handleTelegramLink } = await import("./delivery-routes");
const { afterReportSetup, tipPromptTriggerFor } = await import("$lib/tip-prompt");
const { isSetupUrl, setupPath } = await import("$lib/report-setup");

const env = { TELEGRAM_BOT_USERNAME: "@RedportsBot", TELEGRAM_BOT_TOKEN: "t", PUBLIC_SITE_URL: "https://redports.app" };
const REPORT_ID = "0b6f1d8e-3c2a-4b7e-9f10-1234567890ab";

function profileStub(linkedAt: string | null) {
  return createSupabaseStub((call: StubCall): StubResult | undefined => {
    if (call.table === "profiles" && call.op === "select") {
      return {
        data: { telegram_linked_at: linkedAt, telegram_username: linkedAt ? "boxoffice" : null, telegram_chat_id: linkedAt ? 555 : null },
        error: null,
      };
    }
    return undefined;
  });
}

function noDeliveryChannel(calls: StubCall[]) {
  for (const call of calls) {
    expect(call.columns ?? "").not.toContain("delivery_channel");
    expect(JSON.stringify(call.values ?? {})).not.toContain("delivery_channel");
  }
}

describe("Telegram linking", () => {
  it("reads the link state from telegram_linked_at only", async () => {
    expect(await getTelegramLinkState(profileStub("2026-12-01T00:00:00Z").client, "u")).toEqual({
      linked: true,
      username: "boxoffice",
    });
    expect(await getTelegramLinkState(profileStub(null).client, "u")).toEqual({ linked: false, username: null });
  });

  it("creates a single-use deep link, writing the token through the service-role client", async () => {
    const db = profileStub(null);
    const admin = createSupabaseStub();
    const before = Date.now();
    const result = await createTelegramLink(db.client, admin.client, env, "user-1");
    expect(result.ok && result.url).toMatch(/^https:\/\/t\.me\/RedportsBot\?start=[A-Za-z0-9_-]{43}$/);
    // The user's client only reads.
    expect(db.calls.every((call) => call.op === "select")).toBe(true);
    const upsert = admin.calls.find((call) => call.op === "upsert");
    expect(upsert?.table).toBe("telegram_link_tokens");
    const values = upsert?.values as { user_id: string; token_hash: string; expires_at: string };
    expect(values.user_id).toBe("user-1");
    expect(values.token_hash).toMatch(/^[0-9a-f]{64}$/);
    // 15 minutes, set by the server.
    const ttl = Date.parse(values.expires_at) - before;
    expect(ttl).toBeGreaterThanOrEqual(15 * 60_000);
    expect(ttl).toBeLessThan(15 * 60_000 + 5_000);
    noDeliveryChannel([...db.calls, ...admin.calls]);
  });

  it("refuses a new link while already linked", async () => {
    const db = profileStub("2026-12-01T00:00:00Z");
    const admin = createSupabaseStub();
    expect(await createTelegramLink(db.client, admin.client, env, "user-1")).toEqual({
      ok: false,
      error: "Telegram is already connected.",
    });
    expect(admin.calls).toHaveLength(0);
  });

  it("unlinks by clearing the telegram fields and leaves reports alone", async () => {
    const db = profileStub("2026-12-01T00:00:00Z");
    expect(await unlinkTelegramAccount(db.client, env, "user-1")).toEqual({ ok: true });
    const update = db.calls.find((call) => call.table === "profiles" && call.op === "update");
    expect(update?.values).toEqual({
      telegram_chat_id: null,
      telegram_user_id: null,
      telegram_username: null,
      telegram_linked_at: null,
    });
    expect(db.calls.some((call) => call.table === "reports")).toBe(false);
    noDeliveryChannel(db.calls);
  });

  it("can link again after unlinking", async () => {
    expect((await createTelegramLink(profileStub(null).client, createSupabaseStub().client, env, "user-1")).ok).toBe(true);
  });

  it("won't unlink an account that isn't linked", async () => {
    expect(await unlinkTelegramAccount(profileStub(null).client, env, "user-1")).toEqual({
      ok: false,
      error: "Telegram is not connected.",
    });
  });
});

function jsonRequest(body: unknown, headers: Record<string, string> = {}) {
  return new Request("https://redports.app/api/x", {
    method: "POST",
    headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", ...headers },
    body: JSON.stringify(body),
  });
}

describe("delivery routes", () => {
  it("returns the linked state instead of a link when already linked", async () => {
    const db = profileStub("2026-12-01T00:00:00Z");
    const getAdmin = vi.fn(() => createSupabaseStub().client);
    const response = await handleTelegramLink({
      request: jsonRequest({}),
      userId: "user-1",
      userClient: db.client,
      env,
      getAdmin,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ linked: true, username: "boxoffice" });
  });

  it("refuses cross-site and signed-out requests", async () => {
    const db = profileStub(null);
    const getAdmin = vi.fn(() => createSupabaseStub().client);
    const cross = await handleTelegramLink({
      request: jsonRequest({}, { "sec-fetch-site": "cross-site" }),
      userId: "user-1",
      userClient: db.client,
      env,
      getAdmin,
    });
    expect(cross.status).toBe(403);
    const signedOut = await handleTelegramLink({
      request: jsonRequest({}),
      userId: null,
      userClient: db.client,
      env,
      getAdmin,
    });
    expect(signedOut.status).toBe(401);
    expect(getAdmin).not.toHaveBeenCalled();
  });

  it("checks the channel name and report id", async () => {
    const db = profileStub(null);
    const getAdmin = vi.fn(() => createSupabaseStub().client);
    const base = { userId: "user-1", userClient: db.client, queue: undefined, getAdmin };
    expect((await handleChannelReady({ ...base, request: jsonRequest({ channel: "push" }), reportId: "nope" })).status).toBe(404);
    expect((await handleChannelReady({ ...base, request: jsonRequest({ channel: "sms" }), reportId: REPORT_ID })).status).toBe(400);
    expect(getAdmin).not.toHaveBeenCalled();
  });
});

describe("setup completion", () => {
  it("step 2 is the report page marked as setup", () => {
    expect(setupPath("abc")).toBe("/dashboard/reports/abc?setup=1");
    expect(isSetupUrl(new URL(`https://redports.app${setupPath("abc")}`))).toBe(true);
  });

  it("finishing setup leads to a page that can show the report-added tip prompt", () => {
    const done = new URL(`https://redports.app${afterReportSetup("/dashboard/reports/abc")}`);
    expect(done.pathname).toBe("/dashboard/reports/abc");
    expect(isSetupUrl(done)).toBe(false);
    expect(tipPromptTriggerFor(done)).toBe("report_added");
  });
});
