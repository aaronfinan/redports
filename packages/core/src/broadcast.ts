import type { BroadcastDeliveryStatus } from "./types.js";

/** Where one delivery of an admin broadcast goes. */
export type BroadcastChannel = "push" | "telegram" | "email";

/**
 * Who a broadcast is for: "app" goes to push devices, otherwise Telegram;
 * "email" goes to every sign-in address that hasn't turned announcement
 * emails off.
 */
export type BroadcastAudience = "app" | "email";

export function isBroadcastAudience(value: unknown): value is BroadcastAudience {
  return value === "app" || value === "email";
}

/**
 * What an email broadcast is. "feature": news people can turn off, with an
 * unsubscribe link. "service": outages, maintenance and changes to the
 * service, sent to everyone with no unsubscribe link. Keep "service" to
 * messages people need to use Redports; anything promotional is "feature".
 */
export type BroadcastEmailKind = "feature" | "service";

export function isBroadcastEmailKind(value: unknown): value is BroadcastEmailKind {
  return value === "feature" || value === "service";
}

export interface BroadcastRecipient {
  userId: string;
  /** The user has at least one push subscription. */
  hasPushDevice: boolean;
  telegramChatId: number | null;
  telegramLinkedAt: string | null;
  email?: string | null;
  /** profiles.broadcast_emails; false means feature-news emails are off. */
  broadcastEmails?: boolean;
}

export interface BroadcastRoutingResult {
  channel: BroadcastChannel | null;
  skipReason: string | null;
}

/**
 * "app": push devices first, otherwise Telegram if linked, otherwise skipped.
 * "email": the sign-in address. Feature news skips people who turned it
 * off; service notices go to everyone.
 */
export function routeBroadcastRecipient(
  recipient: BroadcastRecipient,
  audience: BroadcastAudience = "app",
  emailKind: BroadcastEmailKind = "feature",
): BroadcastRoutingResult {
  if (audience === "email") {
    if (emailKind === "feature" && recipient.broadcastEmails === false) {
      return { channel: null, skipReason: "Feature emails turned off" };
    }
    if (!recipient.email?.trim()) return { channel: null, skipReason: "No email address" };
    return { channel: "email", skipReason: null };
  }
  if (recipient.hasPushDevice) return { channel: "push", skipReason: null };
  if (recipient.telegramChatId && recipient.telegramLinkedAt) {
    return { channel: "telegram", skipReason: null };
  }
  return { channel: null, skipReason: "No push device or linked Telegram" };
}

export function isRetryableBroadcastError(error: string | null | undefined): boolean {
  if (!error) return false;
  const normalized = error.toLowerCase();
  if (normalized.includes("rate limit") || normalized.includes("429")) return true;
  if (normalized.includes("timeout") || normalized.includes("temporarily")) return true;
  if (normalized.includes("503") || normalized.includes("502") || normalized.includes("500")) return true;
  return false;
}

export function nextBroadcastDeliveryStatus(
  current: BroadcastDeliveryStatus,
  outcome: "sent" | "failed" | "skipped",
): BroadcastDeliveryStatus {
  if (outcome === "sent") return "sent";
  if (outcome === "skipped") return "skipped";
  return current === "queued" ? "failed" : current;
}

/**
 * Email Service error codes (`error.code` from the send_email binding)
 * worth another attempt: rate and daily limits, and temporary outages.
 * Everything else (suppressed or refused recipient, bad sender, bad
 * content) fails the same way every time.
 */
const RETRYABLE_EMAIL_ERROR_CODES = new Set([
  "E_RATE_LIMIT_EXCEEDED",
  "E_DAILY_LIMIT_EXCEEDED",
  "E_EMAIL_SENDING_NOT_READY",
  "E_INTERNAL_SERVER_ERROR",
]);

export function isRetryableEmailError(code: string | null | undefined): boolean {
  return Boolean(code && RETRYABLE_EMAIL_ERROR_CODES.has(code));
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

/**
 * no-reply@ the site's own domain, for email the app sends itself. The
 * domain must be onboarded to Cloudflare Email Service.
 */
export function noReplyEmailFrom(siteUrl: string): { email: string; name: string } {
  let host = "redports.app";
  try {
    host = new URL(siteUrl).hostname.replace(/^www\./, "") || host;
  } catch {
    // Keep the default.
  }
  return { email: `no-reply@${host}`, name: "Redports" };
}

export interface BroadcastEmail {
  subject: string;
  text: string;
  html: string;
  headers: Record<string, string>;
}

/**
 * The email for one recipient of a broadcast. The message is plain text:
 * paragraphs split on blank lines, line breaks kept, nothing else
 * interpreted. Feature news ends with a link to the opt-out page and has a
 * List-Unsubscribe header; a service notice has neither.
 */
export function buildBroadcastEmail(input: {
  title: string;
  message: string;
  siteUrl: string;
  kind: BroadcastEmailKind;
  /** Needed for feature news. */
  unsubscribeToken?: string | null;
}): BroadcastEmail {
  const site = input.siteUrl.replace(/\/+$/, "");
  const title = input.title.trim();
  const message = input.message.trim();
  const unsubscribeUrl =
    input.kind === "feature" && input.unsubscribeToken
      ? `${site}/email/unsubscribe?token=${encodeURIComponent(input.unsubscribeToken)}`
      : null;

  const footerText = unsubscribeUrl
    ? ["Feature news from Redports.", `Turn these emails off: ${unsubscribeUrl}`]
    : ["A service notice about Redports, sent to every account."];
  const footerHtml = unsubscribeUrl
    ? `Feature news from Redports. <a href="${escapeHtml(unsubscribeUrl)}">Turn these emails off</a>.`
    : "A service notice about Redports, sent to every account.";

  const text = [message, "", "--", ...footerText].join("\n");

  const paragraphs = message
    .split(/\n\s*\n/)
    .map((paragraph) => `<p>${escapeHtml(paragraph.trim()).replace(/\n/g, "<br>")}</p>`)
    .join("\n");

  const html = [
    `<h2>${escapeHtml(title)}</h2>`,
    paragraphs,
    `<p style="margin-top:2em;font-size:12px;color:#666">${footerHtml}</p>`,
  ].join("\n");

  return {
    // Subject lines can't hold line breaks.
    subject: title.replace(/\s+/g, " ").slice(0, 200),
    text,
    html,
    // Email Service refuses a List-Unsubscribe link that isn't https.
    headers: unsubscribeUrl?.startsWith("https://") ? { "List-Unsubscribe": `<${unsubscribeUrl}>` } : {},
  };
}
