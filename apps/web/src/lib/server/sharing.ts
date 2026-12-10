/**
 * Sharing a report with other people, view only (migration 0008).
 *
 * The owner shares by email address. share_report decides, under a lock on
 * the report, whether that address belongs to a confirmed account (shared
 * now) or not (invited: added when someone signs up with it and confirms
 * it). Either way one email goes out through the Worker's `EMAIL` binding,
 * and each one counts towards the owner's daily limit.
 *
 * Recipients never read `reports` rows: the database functions here return
 * only the columns they may see. All of these take the service-role client.
 */

import { emailStrong, escapeHtml, noReplyEmailFrom, renderEmailHtml, renderEmailText } from "@redports/core";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { EmailSender } from "$lib/server/security-email";

/** People one report can be shared with, counting open invitations. */
export const MAX_REPORT_RECIPIENTS = 25;
/** Share emails one account can send per day. */
export const MAX_SHARE_EMAILS_PER_DAY = 20;
export const INVITATION_DAYS = 30;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeShareEmail(value: unknown): { ok: true; email: string } | { ok: false; error: string } {
  const email = String(value ?? "").trim().toLowerCase();
  if (!email) return { ok: false, error: "Enter an email address." };
  if (email.length > 320 || !EMAIL_PATTERN.test(email)) return { ok: false, error: "Enter a valid email address." };
  return { ok: true, email };
}

export type ShareOutcome =
  | "shared"
  | "invited"
  | "already_shared"
  | "already_invited"
  | "self"
  | "full"
  | "rate_limited"
  | "not_found";

const OUTCOMES: readonly ShareOutcome[] = [
  "shared",
  "invited",
  "already_shared",
  "already_invited",
  "self",
  "full",
  "rate_limited",
  "not_found",
];

export type ShareResult =
  | { ok: true; outcome: ShareOutcome; message: string }
  | { ok: false; status: number; error: string };

function siteBase(siteUrl: string): string {
  return siteUrl.replace(/\/+$/, "");
}

export interface ShareEmailParams {
  ownerEmail: string;
  reportName: string;
  reportId: string;
  recipientEmail: string;
  siteUrl: string;
}

function shareEmail(
  params: ShareEmailParams,
  input: { title: string; pitch?: string; action: { label: string; url: string }; lead?: string; smallPrint: string[] },
) {
  const owner = escapeHtml(params.ownerEmail);
  const report = escapeHtml(params.reportName);
  const subject = `${params.ownerEmail} shared "${params.reportName}" on Redports`;
  const sharedText = `${params.ownerEmail} shared the Redports report "${params.reportName}" with this email address. View only.`;
  const sharedHtml = `${emailStrong(owner)} shared the Redports report ${emailStrong(report)} with this email address. View only.`;
  const notYou = `Don't know ${params.ownerEmail}? Ignore this email.`;
  const text = renderEmailText({
    paragraphs: [sharedText, input.pitch, input.lead].filter((line): line is string => Boolean(line)),
    action: input.action,
    smallPrint: [...input.smallPrint, notYou],
  });
  const html = renderEmailHtml({
    title: input.title,
    preheader: `${owner} shared ${report}.`,
    homeUrl: escapeHtml(siteBase(params.siteUrl)),
    paragraphs: [sharedHtml, ...[input.pitch, input.lead].filter((line): line is string => Boolean(line)).map(escapeHtml)],
    button: { label: escapeHtml(input.action.label), url: escapeHtml(input.action.url) },
    smallPrint: [...input.smallPrint, notYou].map(escapeHtml),
  });
  return { subject, text, html };
}

/** To someone who already has an account: the report is on their dashboard. */
export function reportSharedEmail(params: ShareEmailParams) {
  return shareEmail(params, {
    title: "Report shared",
    action: { label: "Open report", url: `${siteBase(params.siteUrl)}/dashboard/reports/${params.reportId}` },
    smallPrint: [],
  });
}

/** To an address with no confirmed account: sign up with it to see the report. */
export function shareInvitationEmail(params: ShareEmailParams) {
  return shareEmail(params, {
    title: "Report shared",
    pitch: "Redports shows live Red61 reports on your phone. Free (tips accepted).",
    lead: "Sign up with this email address to see it.",
    action: {
      label: "Sign up",
      url: `${siteBase(params.siteUrl)}/signup?email=${encodeURIComponent(params.recipientEmail)}`,
    },
    smallPrint: [`The invitation lasts ${INVITATION_DAYS} days.`],
  });
}

async function sendShareEmail(
  sender: EmailSender | undefined,
  kind: "shared" | "invited",
  params: ShareEmailParams,
): Promise<boolean> {
  if (!sender) return false;
  const message = kind === "shared" ? reportSharedEmail(params) : shareInvitationEmail(params);
  try {
    await sender.send({ from: noReplyEmailFrom(params.siteUrl), to: params.recipientEmail, ...message });
    return true;
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? String(error.code) : "unknown";
    console.error(`Share email failed (${code}).`);
    return false;
  }
}

export interface ShareReportInput {
  admin: SupabaseClient;
  sender: EmailSender | undefined;
  ownerId: string;
  ownerEmail: string;
  reportId: string;
  reportName: string;
  recipientEmail: string;
  siteUrl: string;
}

export async function shareReport(input: ShareReportInput): Promise<ShareResult> {
  const { data, error } = await input.admin.rpc("share_report", {
    p_owner_id: input.ownerId,
    p_report_id: input.reportId,
    p_email: input.recipientEmail,
    p_max_recipients: MAX_REPORT_RECIPIENTS,
    p_max_per_day: MAX_SHARE_EMAILS_PER_DAY,
  });
  const outcome = OUTCOMES.find((value) => value === data);
  if (error || !outcome) {
    console.error(`Report ${input.reportId}: share failed (${error?.code ?? "no result"}).`);
    return { ok: false, status: 500, error: "Couldn't share the report. Try again." };
  }

  const email = input.recipientEmail;
  switch (outcome) {
    case "not_found":
      return { ok: false, status: 404, error: "Report not found." };
    case "self":
      return { ok: false, status: 400, error: "That's the email address of this account." };
    case "full":
      return {
        ok: false,
        status: 400,
        error: `Limit of ${MAX_REPORT_RECIPIENTS} people reached. Remove someone to add another.`,
      };
    case "rate_limited":
      return {
        ok: false,
        status: 429,
        error: `Limit of ${MAX_SHARE_EMAILS_PER_DAY} shares a day reached. Try again tomorrow.`,
      };
    case "already_shared":
      return { ok: true, outcome, message: `Already shared with ${email}.` };
    case "already_invited":
      return { ok: true, outcome, message: `${email} is already invited. Invitation renewed for ${INVITATION_DAYS} days.` };
  }

  const sent = await sendShareEmail(input.sender, outcome, {
    ownerEmail: input.ownerEmail,
    reportName: input.reportName,
    reportId: input.reportId,
    recipientEmail: email,
    siteUrl: input.siteUrl,
  });
  if (outcome === "shared") {
    return { ok: true, outcome, message: `Shared with ${email}.` };
  }
  return {
    ok: true,
    outcome,
    message: sent
      ? `Invitation sent to ${email}. The report is added when they sign up with that address.`
      : `${email} is invited, but the email couldn't be sent. Ask them to sign up with that address.`,
  };
}

/** Adds shares waiting for this account's confirmed address. Best effort. */
export async function claimPendingShares(admin: SupabaseClient, userId: string): Promise<number> {
  const { data, error } = await admin.rpc("claim_pending_report_shares", { p_user_id: userId });
  if (error) {
    console.error(`Pending share claim failed (${error.code ?? "unknown"}).`);
    return 0;
  }
  return Number(data) || 0;
}

/** What a recipient may see of a shared report. */
export interface SharedReport {
  id: string;
  name: string;
  num_events: number;
  num_venues: number;
  is_active: boolean;
  credentials_invalid_at: string | null;
  currency_code: string;
  currency_symbol: string;
  daily_update_timezone: string;
  owner_email: string;
  shared_at: string;
  /** The recipient's own daily update. */
  push_enabled: boolean;
  telegram_enabled: boolean;
  daily_updates: boolean;
  daily_update_time: string;
  daily_update_mode: "every_day" | "on_change";
}

export async function listSharedReports(admin: SupabaseClient, userId: string): Promise<SharedReport[]> {
  const { data, error } = await admin.rpc("list_shared_reports", { p_user_id: userId });
  if (error) {
    console.error(`Shared reports load failed (${error.code ?? "unknown"}).`);
    return [];
  }
  return (data ?? []) as SharedReport[];
}

export async function loadSharedReport(
  admin: SupabaseClient,
  userId: string,
  reportId: string,
): Promise<SharedReport | null> {
  const { data, error } = await admin.rpc("list_shared_reports", { p_user_id: userId, p_report_id: reportId });
  if (error) {
    console.error(`Report ${reportId}: shared load failed (${error.code ?? "unknown"}).`);
    return null;
  }
  return ((data ?? []) as SharedReport[])[0] ?? null;
}

export interface ReportRecipient {
  email: string;
  user_id: string | null;
  pending: boolean;
  created_at: string;
}

export async function listReportRecipients(
  admin: SupabaseClient,
  ownerId: string,
  reportId: string,
): Promise<ReportRecipient[]> {
  const { data, error } = await admin.rpc("list_report_recipients", { p_owner_id: ownerId, p_report_id: reportId });
  if (error) {
    console.error(`Report ${reportId}: recipients load failed (${error.code ?? "unknown"}).`);
    return [];
  }
  return (data ?? []) as ReportRecipient[];
}

/**
 * The owner removes someone, or cancels an invitation. The user's own
 * client: the delete policies only let the report's owner do this.
 */
export async function removeRecipient(
  userClient: SupabaseClient,
  reportId: string,
  target: { userId: string } | { email: string },
): Promise<boolean> {
  const query =
    "userId" in target
      ? userClient.from("report_shares").delete().eq("report_id", reportId).eq("user_id", target.userId)
      : userClient.from("pending_report_shares").delete().eq("report_id", reportId).eq("email", target.email);
  const { error } = await query;
  if (error) {
    console.error(`Report ${reportId}: remove recipient failed (${error.code ?? "unknown"}).`);
    return false;
  }
  return true;
}

/** A recipient leaves a shared report. */
export async function leaveSharedReport(userClient: SupabaseClient, userId: string, reportId: string): Promise<boolean> {
  const { error } = await userClient.from("report_shares").delete().eq("report_id", reportId).eq("user_id", userId);
  if (error) {
    console.error(`Report ${reportId}: leave failed (${error.code ?? "unknown"}).`);
    return false;
  }
  return true;
}
