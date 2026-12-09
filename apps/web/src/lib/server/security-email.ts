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

/** no-reply@ the site's own domain (it must be onboarded to Cloudflare Email Service). */
export function securityEmailFrom(siteUrl: string): { email: string; name: string } {
  let host = "redports.app";
  try {
    host = new URL(siteUrl).hostname.replace(/^www\./, "") || host;
  } catch {
    // Keep the default.
  }
  return { email: `no-reply@${host}`, name: "Redports" };
}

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

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

export function passkeyAddedEmail(params: { passkeyName: string; siteUrl: string; when: Date }) {
  const when = params.when.toUTCString();
  const accountUrl = `${params.siteUrl.replace(/\/+$/, "")}/dashboard/account#passkeys`;
  const subject = "Passkey added to Redports account";
  const text = [
    `A passkey (${params.passkeyName}) was added to the Redports account for this email address on ${when}.`,
    "",
    "It can be used to sign in instead of your password.",
    "",
    `If this wasn't you, remove it and change your password: ${accountUrl}`,
  ].join("\n");
  const html = [
    "<h2>A passkey was added</h2>",
    `<p>A passkey (<strong>${escapeHtml(params.passkeyName)}</strong>) was added to the Redports account for this email address on ${escapeHtml(when)}.</p>`,
    "<p>It can be used to sign in instead of your password.</p>",
    `<p>If this wasn't you, <a href="${escapeHtml(accountUrl)}">remove it</a> and change your password.</p>`,
  ].join("\n");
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
