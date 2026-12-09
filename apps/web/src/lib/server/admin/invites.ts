import { parseReportLimitInput } from "@redports/core";
import type { SupabaseClient } from "@supabase/supabase-js";
import { inviteAcceptRedirectTo } from "$lib/server/auth";
import { setReportLimit } from "$lib/server/admin/overrides";

export interface InviteUserInput {
  email: string;
  isAdmin: boolean;
  /** Optional report limit; null keeps the default of 10. */
  maxReports: number | null;
  reason: string;
  appliedBy: string;
  siteOrigin: string;
}

export type InviteUserResult =
  | { ok: true; userId: string; message: string; existingAccount: boolean }
  | { ok: false; error: string };

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function parseInviteForm(formData: FormData): InviteUserInput | { error: string } {
  const email = normalizeEmail(String(formData.get("email") ?? ""));
  const isAdmin = formData.get("isAdmin") === "on";
  const reason = String(formData.get("reason") ?? "").trim();
  const maxReportsRaw = String(formData.get("maxReports") ?? "").trim();

  if (!email) return { error: "Enter an email address." };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { error: "Enter a valid email address." };
  }

  let maxReports: number | null = null;
  if (maxReportsRaw) {
    const limit = parseReportLimitInput(maxReportsRaw);
    if (!limit.ok) return { error: limit.error };
    maxReports = limit.maxReports;
    if (!reason) return { error: "Enter a reason for the report limit." };
  }

  return { email, isAdmin, maxReports, reason, appliedBy: "", siteOrigin: "" };
}

async function findProfileByEmail(
  supabase: SupabaseClient,
  email: string,
): Promise<{ id: string } | null> {
  const { data } = await supabase
    .from("profiles")
    .select("id")
    .eq("email", email)
    .maybeSingle();
  return data ? { id: data.id } : null;
}

export type AdminGrantResult = "granted" | "not_confirmed" | { error: string };

/**
 * Sets is_admin only on an account whose email address is confirmed.
 * A new invitee (or anyone who signed up with that address and never
 * confirmed it) hasn't proved they own it, so nothing is granted until they
 * accept the invitation and the admin runs the invite again.
 */
export async function grantAdminIfConfirmed(supabase: SupabaseClient, userId: string): Promise<AdminGrantResult> {
  const { data, error } = await supabase.auth.admin.getUserById(userId);
  if (error || !data?.user) {
    return { error: error?.message ?? "account not found" };
  }
  if (!data.user.email_confirmed_at) {
    return "not_confirmed";
  }

  const { data: updated, error: updateError } = await supabase
    .from("profiles")
    .update({ is_admin: true })
    .eq("id", userId)
    .select("id");
  if (updateError) return { error: updateError.message };
  if (!updated || updated.length === 0) return { error: "profile not found" };
  return "granted";
}

export async function inviteUser(
  supabase: SupabaseClient,
  input: InviteUserInput,
): Promise<InviteUserResult> {
  const email = normalizeEmail(input.email);
  const redirectTo = inviteAcceptRedirectTo(input.siteOrigin);

  const { data: invited, error: inviteError } = await supabase.auth.admin.inviteUserByEmail(email, {
    redirectTo,
  });

  let userId = invited?.user?.id;
  let existingAccount = false;

  if (inviteError) {
    const alreadyRegistered =
      inviteError.code === "email_exists" || inviteError.message?.toLowerCase().includes("already been registered");
    if (!alreadyRegistered) {
      return { ok: false, error: inviteError.message };
    }

    const existing = await findProfileByEmail(supabase, email);
    if (!existing) {
      return { ok: false, error: "Account exists but could not be resolved. Try again or use the user detail page." };
    }

    userId = existing.id;
    existingAccount = true;
  }

  if (!userId) {
    return { ok: false, error: "Could not create or resolve the invited user." };
  }

  if (input.maxReports !== null) {
    const limitResult = await setReportLimit(supabase, {
      userId,
      maxReports: input.maxReports,
      reason: input.reason,
      appliedBy: input.appliedBy,
    });
    if (!limitResult.ok) return { ok: false, error: limitResult.error };
  }

  const sentNote = existingAccount ? "Account already exists; no email sent." : "Invitation sent.";
  const limitNote = input.maxReports !== null ? ` Report limit set to ${input.maxReports}.` : "";

  let adminNote = "";
  if (input.isAdmin) {
    const grant = await grantAdminIfConfirmed(supabase, userId);
    if (grant === "not_confirmed") {
      adminNote = " Admin access not granted: the email address isn't confirmed yet. Invite again with admin ticked once they've accepted.";
    } else if (grant !== "granted") {
      return { ok: false, error: `${sentNote}${limitNote} Admin access couldn't be granted: ${grant.error}` };
    } else {
      adminNote = " Admin access granted.";
    }
  }

  const message = `${sentNote}${limitNote}${adminNote}`;

  return { ok: true, userId, message, existingAccount };
}
