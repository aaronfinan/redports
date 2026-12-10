/**
 * Security notices the app sends itself, through the Worker's `EMAIL`
 * binding (Cloudflare Email Service). Supabase Auth emails about an added
 * authenticator app, but not about an added passkey, so that one is sent
 * from here.
 *
 * Best effort: a failed send is logged and never blocks the change it
 * reports. Without the binding (local dev, a self-hosted copy without
 * email) nothing is sent.
 */

import { emailStrong, escapeHtml, noReplyEmailFrom, renderEmailHtml, renderEmailText } from "@redports/core";

/** no-reply@ the site's own domain (it must be onboarded to Cloudflare Email Service). */
export const securityEmailFrom = noReplyEmailFrom;

/** The part of the `send_email` binding used here. */
export interface EmailSender {
  send(message: {
    from: { email: string; name: string };
    to: string;
    subject: string;
    text: string;
    html: string;
  }): Promise<{ messageId: string }>;
}

export function passkeyAddedEmail(params: { passkeyName: string; siteUrl: string; when: Date }) {
  const when = params.when.toUTCString();
  const site = params.siteUrl.replace(/\/+$/, "");
  const accountUrl = `${site}/dashboard/account#passkeys`;
  const subject = "Passkey added to Redports";
  const text = renderEmailText({
    paragraphs: [`A passkey (${params.passkeyName}) was added to the Redports account for this email address on ${when}.`],
    smallPrint: [`Not you? Remove it and change the password: ${accountUrl}`],
  });
  const html = renderEmailHtml({
    title: "Passkey added",
    preheader: `${escapeHtml(params.passkeyName)} can now log in to Redports.`,
    homeUrl: escapeHtml(site),
    paragraphs: [
      `A passkey (${emailStrong(escapeHtml(params.passkeyName))}) was added to the Redports account for this email address on ${escapeHtml(when)}.`,
    ],
    button: { label: "Open Account page", url: escapeHtml(accountUrl) },
    smallPrint: ["Not you? Remove it there and change the password."],
  });
  return { subject, text, html };
}

export async function sendPasskeyAddedEmail(
  sender: EmailSender | undefined,
  to: string | null | undefined,
  params: { passkeyName: string; siteUrl: string; when?: Date },
): Promise<boolean> {
  if (!sender || !to) return false;
  const message = passkeyAddedEmail({ ...params, when: params.when ?? new Date() });
  try {
    await sender.send({ from: securityEmailFrom(params.siteUrl), to, ...message });
    return true;
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? String(error.code) : "unknown";
    console.error(`Passkey-added email failed (${code}).`);
    return false;
  }
}
