import { parseReportLimitInput } from "@redports/core";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Per-account report limits (account_overrides.max_reports). Without a row
 * the fair-use default of 10 applies. Lowering a limit below the current
 * count never deletes or pauses reports; it only stops new ones.
 */

export interface ReportLimitInput {
  userId: string;
  maxReports: number;
  reason: string;
  appliedBy: string;
}

export function parseReportLimitForm(formData: FormData): Omit<ReportLimitInput, "appliedBy"> | { error: string } {
  const userId = String(formData.get("userId") ?? "").trim();
  if (!userId) return { error: "Missing user ID." };

  const limit = parseReportLimitInput(formData.get("maxReports"));
  if (!limit.ok) return { error: limit.error };

  const reason = String(formData.get("reason") ?? "").trim();
  if (!reason) return { error: "Enter a reason for this report limit." };

  return { userId, maxReports: limit.maxReports, reason };
}

export async function setReportLimit(
  supabase: SupabaseClient,
  input: ReportLimitInput,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await supabase.from("account_overrides").upsert({
    user_id: input.userId,
    max_reports: input.maxReports,
    reason: input.reason,
    applied_by: input.appliedBy,
    updated_at: new Date().toISOString(),
  });
  if (error) return { ok: false, error: "Couldn't save the report limit." };
  return { ok: true };
}

export async function removeReportLimit(
  supabase: SupabaseClient,
  userId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data, error } = await supabase
    .from("account_overrides")
    .delete()
    .eq("user_id", userId)
    .select("user_id");
  if (error) return { ok: false, error: "Couldn't remove the report limit." };
  if (!data || (Array.isArray(data) && data.length === 0)) {
    return { ok: false, error: "This account already uses the default limit." };
  }
  return { ok: true };
}
