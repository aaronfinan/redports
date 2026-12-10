import { describe, expect, it } from "vitest";
import {
  buildBroadcastEmail,
  isRetryableBroadcastError,
  isRetryableEmailError,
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

describe("routeBroadcastRecipient: email", () => {
  const base = { userId: "user-1", hasPushDevice: true, telegramChatId: null, telegramLinkedAt: null };

  it("sends to the sign-in address, whatever devices the user has", () => {
    expect(routeBroadcastRecipient({ ...base, email: "a@example.com", broadcastEmails: true }, "email")).toEqual({
      channel: "email",
      skipReason: null,
    });
  });

  it("skips people who turned feature emails off", () => {
    expect(routeBroadcastRecipient({ ...base, email: "a@example.com", broadcastEmails: false }, "email", "feature")).toEqual({
      channel: null,
      skipReason: "Feature emails turned off",
    });
  });

  it("sends service notices even to people who turned feature emails off", () => {
    expect(routeBroadcastRecipient({ ...base, email: "a@example.com", broadcastEmails: false }, "email", "service")).toEqual({
      channel: "email",
      skipReason: null,
    });
  });

  it("skips accounts with no address", () => {
    expect(routeBroadcastRecipient({ ...base, email: " " }, "email").skipReason).toBe("No email address");
  });
});

describe("isRetryableEmailError", () => {
  it("retries limits and outages only", () => {
    expect(isRetryableEmailError("E_RATE_LIMIT_EXCEEDED")).toBe(true);
    expect(isRetryableEmailError("E_DAILY_LIMIT_EXCEEDED")).toBe(true);
    expect(isRetryableEmailError("E_RECIPIENT_SUPPRESSED")).toBe(false);
    expect(isRetryableEmailError(undefined)).toBe(false);
  });
});

describe("buildBroadcastEmail", () => {
  const email = buildBroadcastEmail({
    title: "Maintenance\ntonight",
    message: "Reports pause at 22:00.\nBack by 23:00.\n\n<b>Sorry</b> & thanks.",
    siteUrl: "https://redports.app/",
    kind: "feature",
    unsubscribeToken: "tok-1",
  });

  it("puts the title in the subject on one line", () => {
    expect(email.subject).toBe("Maintenance tonight");
  });

  it("escapes the message and keeps its paragraphs and line breaks", () => {
    expect(email.html).toContain("Reports pause at 22:00.<br>Back by 23:00.\n");
    expect(email.html).toContain("&#60;b&#62;Sorry&#60;/b&#62; &#38; thanks.\n");
    expect(email.html).not.toContain("<b>Sorry");
  });

  it("uses the branded layout", () => {
    expect(email.html).toContain("<!DOCTYPE html>");
    expect(email.html).toContain("Live Red61 reports on your phone");
    expect(email.html).toContain("studio project");
  });

  it("links to the opt-out page in the body and the List-Unsubscribe header", () => {
    const url = "https://redports.app/email/unsubscribe?token=tok-1";
    expect(email.text).toContain(url);
    expect(email.html).toContain(url);
    expect(email.headers).toEqual({ "List-Unsubscribe": `<${url}>` });
  });

  it("leaves the header out for a non-https site", () => {
    const local = buildBroadcastEmail({ title: "t", message: "m", siteUrl: "http://localhost:5173", kind: "feature", unsubscribeToken: "x" });
    expect(local.headers).toEqual({});
  });

  it("gives a service notice no unsubscribe link or header", () => {
    const notice = buildBroadcastEmail({ title: "Outage", message: "Down.", siteUrl: "https://redports.app", kind: "service", unsubscribeToken: "tok-1" });
    expect(notice.text).not.toContain("unsubscribe");
    expect(notice.html).not.toContain("unsubscribe");
    expect(notice.text).toContain("A service notice about Redports, sent to every account.");
    expect(notice.headers).toEqual({});
  });
});
