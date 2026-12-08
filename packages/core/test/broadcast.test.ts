import { describe, expect, it } from "vitest";
import {
  isRetryableBroadcastError,
  nextBroadcastDeliveryStatus,
  routeBroadcastRecipient,
} from "../src/broadcast.js";

describe("routeBroadcastRecipient", () => {
  const base = { userId: "user-1", hasPushDevice: false, telegramChatId: null, telegramLinkedAt: null };

  it("prefers push devices", () => {
    expect(
      routeBroadcastRecipient({ ...base, hasPushDevice: true, telegramChatId: 1, telegramLinkedAt: "2026-01-01T00:00:00.000Z" }),
    ).toEqual({ channel: "push", skipReason: null });
  });

  it("falls back to linked Telegram", () => {
    expect(routeBroadcastRecipient({ ...base, telegramChatId: 123, telegramLinkedAt: "2026-01-01T00:00:00.000Z" })).toEqual({
      channel: "telegram",
      skipReason: null,
    });
  });

  it("skips users with neither", () => {
    expect(routeBroadcastRecipient({ ...base, telegramChatId: 123 }).channel).toBeNull();
    expect(routeBroadcastRecipient(base).skipReason).toBe("No push device or linked Telegram");
  });
});

describe("isRetryableBroadcastError", () => {
  it("retries rate limits and transient server errors", () => {
    expect(isRetryableBroadcastError("HTTP 429 rate limit exceeded")).toBe(true);
    expect(isRetryableBroadcastError("upstream temporarily unavailable")).toBe(true);
    expect(isRetryableBroadcastError("invalid phone number")).toBe(false);
  });
});

describe("nextBroadcastDeliveryStatus", () => {
  it("marks first failure as failed from queued", () => {
    expect(nextBroadcastDeliveryStatus("queued", "failed")).toBe("failed");
  });
});
