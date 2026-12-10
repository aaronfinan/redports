/**
 * The one Redports email design: wordmark, white card, footer. Every email
 * uses it, the ones the app sends itself and the Supabase Auth templates in
 * supabase/templates/ (generated from `authEmailTemplates`, see
 * packages/core/test/email-templates.test.ts).
 *
 * Inline styles only: email clients drop <style> blocks and classes.
 */

import { SUPPORT_EMAIL } from "./fair-use.js";

export function escapeHtml(value: string): string {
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

const COLOR = {
  page: "#f9f9fa",
  card: "#ffffff",
  border: "#dedfe3",
  ink: "#2d2928",
  body: "#615b59",
  muted: "#8e8886",
  red: "#a82222",
  teho: "#3b5bdb",
};

const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

/** Bold an inline value, such as an email address, inside body copy. */
export function emailStrong(html: string): string {
  return `<strong style="color: ${COLOR.ink}">${html}</strong>`;
}

/** A link inside body copy or small print. */
export function emailLink(url: string, labelHtml: string): string {
  return `<a href="${url}" style="color: ${COLOR.red}; font-weight: 600; text-decoration: none">${labelHtml}</a>`;
}

export interface EmailLayout {
  /** Escaped (or trusted) HTML for the <title> and the heading. */
  title: string;
  /** Inbox preview line, escaped. */
  preheader?: string;
  /** Link for the wordmark, already escaped. */
  homeUrl: string;
  /** Body paragraphs, as HTML. */
  paragraphs: string[];
  /** The main action. The URL must already be safe for an attribute. */
  button?: { label: string; url: string };
  /** Grey lines under the button, as HTML. */
  smallPrint?: string[];
  /** Extra footer line above the credit, as HTML (an unsubscribe link). */
  footerNote?: string;
}

/** Full HTML document for one email. All strings go in as given: escape first. */
export function renderEmailHtml(layout: EmailLayout): string {
  const paragraphs = layout.paragraphs
    .map(
      (html) =>
        `                <p style="margin: 0 0 16px; font-size: 15px; line-height: 1.5; color: ${COLOR.body}">\n                  ${html}\n                </p>`,
    )
    .join("\n");

  const button = layout.button
    ? `
                <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin: 8px 0 24px">
                  <tr>
                    <td align="center" bgcolor="${COLOR.red}" style="border-radius: 10px">
                      <a
                        href="${layout.button.url}"
                        style="display: inline-block; padding: 14px 24px; font-size: 14px; font-weight: 600; line-height: 1; color: #ffffff; text-decoration: none; border-radius: 10px"
                        >${layout.button.label}</a
                      >
                    </td>
                  </tr>
                </table>`
    : "";

  const smallPrint = (layout.smallPrint ?? [])
    .map(
      (html, index, all) =>
        `                <p style="margin: ${index === all.length - 1 ? "0" : "0 0 12px"}; font-size: 13px; line-height: 1.5; color: ${COLOR.muted}">\n                  ${html}\n                </p>`,
    )
    .join("\n");

  const footerNote = layout.footerNote
    ? `
                <p style="margin: 0 0 8px; font-size: 13px; line-height: 1.5; color: ${COLOR.muted}">
                  ${layout.footerNote}
                </p>`
    : "";

  const preheader = layout.preheader
    ? `
    <div style="display: none; max-height: 0; overflow: hidden; opacity: 0; mso-hide: all; font-size: 1px; line-height: 1px; color: ${COLOR.page}">
      ${layout.preheader}
    </div>
`
    : "";

  return `<!DOCTYPE html>
<html lang="en-GB">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="light" />
    <meta name="supported-color-schemes" content="light" />
    <title>${layout.title}</title>
  </head>
  <body style="margin: 0; padding: 0; background-color: ${COLOR.page}; color: ${COLOR.ink}; font-family: ${FONT}; font-size: 15px; line-height: 1.5; -webkit-font-smoothing: antialiased">${preheader}
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color: ${COLOR.page}">
      <tr>
        <td align="center" style="padding: 40px 16px">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width: 520px">
            <tr>
              <td align="center" style="padding-bottom: 24px">
                <a href="${layout.homeUrl}" style="font-size: 20px; font-weight: 700; letter-spacing: -0.02em; text-decoration: none"
                  ><span style="color: ${COLOR.red}">Red</span><span style="color: ${COLOR.ink}">ports</span></a
                >
              </td>
            </tr>
            <tr>
              <td style="background-color: ${COLOR.card}; border: 1px solid ${COLOR.border}; border-radius: 16px; padding: 32px 28px">
                <h1 style="margin: 0 0 12px; font-size: 24px; font-weight: 650; line-height: 1.2; letter-spacing: -0.01em; color: ${COLOR.ink}">
                  ${layout.title}
                </h1>
${paragraphs}${button}
${smallPrint}
              </td>
            </tr>
            <tr>
              <td align="center" style="padding-top: 24px">${footerNote}
                <p style="margin: 0 0 8px; font-size: 13px; line-height: 1.5; color: ${COLOR.muted}">
                  Live Red61 reports on your phone
                </p>
                <p style="margin: 0 0 8px; font-size: 13px; line-height: 1.5; color: ${COLOR.muted}">
                  A
                  <a href="https://teho.studio" style="color: ${COLOR.teho}; text-decoration: none; font-family: 'Young Serif', Georgia, 'Times New Roman', serif; font-size: 14px; font-weight: 400; letter-spacing: -0.02em">teho</a>
                  studio project
                </p>
                <p style="margin: 0; font-size: 13px; line-height: 1.5; color: ${COLOR.muted}">
                  Questions? ${emailLink(`mailto:${SUPPORT_EMAIL}`, SUPPORT_EMAIL)}
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>
`;
}

/** Plain-text part to match: body, action link, small print, sign-off. */
export function renderEmailText(parts: {
  paragraphs: string[];
  action?: { label: string; url: string };
  smallPrint?: string[];
  footer?: string[];
}): string {
  const lines: string[] = [];
  for (const paragraph of parts.paragraphs) lines.push(paragraph, "");
  if (parts.action) lines.push(`${parts.action.label}: ${parts.action.url}`, "");
  for (const line of parts.smallPrint ?? []) lines.push(line, "");
  lines.push("--", ...(parts.footer ?? []), `Redports. Questions? ${SUPPORT_EMAIL}`);
  return lines.join("\n");
}

/** A Supabase Auth email: Go template placeholders are kept as written. */
export interface AuthEmailTemplate {
  /** File name in supabase/templates/. */
  file: string;
  /** config.toml section: [auth.email.template.<name>] or [auth.email.notification.<name>]. */
  section: "template" | "notification";
  name: string;
  /** Keys in the Management API's auth config. */
  subjectKey: string;
  contentKey: string;
  subject: string;
  html: string;
}

const SITE = "{{ .SiteURL }}";
const confirmUrl = (type: string) =>
  `${SITE}/auth/confirm?token_hash={{ .TokenHash }}&amp;type=${type}&amp;next={{ .RedirectTo | urlquery }}`;
const fallbackLink = (url: string) =>
  `Or open this link:<br />\n                  <a href="${url}" style="color: ${COLOR.red}; word-break: break-all">${url}</a>`;
const accountUrl = `${SITE}/dashboard/account`;
/** Supabase's mailer_otp_exp, set to 3600 seconds on the hosted project. */
const LINK_LIFETIME = "Expires in 1 hour and works once.";

function linkEmail(input: {
  name: string;
  file: string;
  subject: string;
  title: string;
  preheader: string;
  paragraph: string;
  button: string;
  url: string;
  notYou: string;
}): AuthEmailTemplate {
  return {
    file: input.file,
    section: "template",
    name: input.name,
    subjectKey: `mailer_subjects_${input.name}`,
    contentKey: `mailer_templates_${input.name}_content`,
    subject: input.subject,
    html: renderEmailHtml({
      title: input.title,
      preheader: input.preheader,
      homeUrl: SITE,
      paragraphs: [input.paragraph],
      button: { label: input.button, url: input.url },
      smallPrint: [`${LINK_LIFETIME} ${input.notYou}`, fallbackLink(input.url)],
    }),
  };
}

function notice(input: {
  name: string;
  subject: string;
  title: string;
  paragraph: string;
}): AuthEmailTemplate {
  return {
    file: `${input.name}_notification.html`,
    section: "notification",
    name: input.name,
    subjectKey: `mailer_subjects_${input.name}_notification`,
    contentKey: `mailer_templates_${input.name}_notification_content`,
    subject: input.subject,
    html: renderEmailHtml({
      title: input.title,
      preheader: input.title,
      homeUrl: SITE,
      paragraphs: [input.paragraph],
      button: { label: "Open Account page", url: accountUrl },
      smallPrint: [`Not you? Email ${emailLink(`mailto:${SUPPORT_EMAIL}`, SUPPORT_EMAIL)} now.`],
    }),
  };
}

/** Every Supabase Auth email Redports customises, in sync order. */
export const authEmailTemplates: AuthEmailTemplate[] = [
  linkEmail({
    name: "confirmation",
    file: "confirmation.html",
    subject: "Confirm email for Redports",
    title: "Confirm email",
    preheader: "One click to finish setting up Redports.",
    paragraph: `Confirm ${emailStrong("{{ .Email }}")} to finish setting up Redports.`,
    button: "Confirm email",
    url: confirmUrl("email"),
    notYou: "No account created? Ignore this email.",
  }),
  linkEmail({
    name: "recovery",
    file: "recovery.html",
    subject: "Reset Redports password",
    title: "Reset password",
    preheader: "Choose a new Redports password.",
    paragraph: `A password reset was requested for ${emailStrong("{{ .Email }}")}.`,
    button: "Choose a new password",
    url: confirmUrl("recovery"),
    notYou: "Not requested? Ignore this email.",
  }),
  linkEmail({
    name: "magic_link",
    file: "magic_link.html",
    subject: "Log in to Redports",
    title: "Log in to Redports",
    preheader: "A one-time sign-in link for Redports.",
    paragraph: `A one-time sign-in link for ${emailStrong("{{ .Email }}")}.`,
    button: "Log in",
    url: "{{ .ConfirmationURL }}",
    notYou: "Not requested? Ignore this email.",
  }),
  linkEmail({
    name: "invite",
    file: "invite.html",
    subject: "Invitation to Redports",
    title: "Invitation to Redports",
    preheader: "Live Red61 reports on your phone.",
    paragraph: `${emailStrong("{{ .Email }}")} has been invited to Redports: live Red61 reports on your phone.`,
    button: "Accept invitation",
    url: confirmUrl("invite"),
    notYou: "Not expected? Ignore this email.",
  }),
  linkEmail({
    name: "email_change",
    file: "email_change.html",
    subject: "Confirm new email for Redports",
    title: "Confirm new email",
    preheader: "Confirm the new email address for Redports.",
    paragraph: `Confirm ${emailStrong("{{ .NewEmail }}")} as the new email address for this Redports account.`,
    button: "Confirm new email",
    url: confirmUrl("email_change"),
    notYou: `Not requested? Email ${emailLink(`mailto:${SUPPORT_EMAIL}`, SUPPORT_EMAIL)} now.`,
  }),
  notice({
    name: "password_changed",
    subject: "Redports password changed",
    title: "Password changed",
    paragraph: `The password for ${emailStrong("{{ .Email }}")} on Redports was changed.`,
  }),
  notice({
    name: "email_changed",
    subject: "Redports email address changed",
    title: "Email address changed",
    paragraph: `The Redports account email changed from ${emailStrong("{{ .OldEmail }}")} to ${emailStrong("{{ .Email }}")}.`,
  }),
  notice({
    name: "mfa_factor_enrolled",
    subject: "Authenticator app added to Redports",
    title: "Authenticator app added",
    paragraph: `An authenticator app was added to the Redports account for ${emailStrong("{{ .Email }}")}.`,
  }),
  notice({
    name: "mfa_factor_unenrolled",
    subject: "Authenticator app removed from Redports",
    title: "Authenticator app removed",
    paragraph: `An authenticator app was removed from the Redports account for ${emailStrong("{{ .Email }}")}.`,
  }),
];
