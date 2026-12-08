import { formatMoneyMinorUnits, resolveReportLimit, sumByCurrency } from "@redports/core";
import type { SupabaseClient } from "@supabase/supabase-js";

export interface AdminUserSummary {
  id: string;
  email: string;
  /** Telegram is linked (telegram_linked_at set). */
  telegramLinked: boolean;
  createdAt: string | null;
  reportCount: number;
  /** Effective cap: the override, or the default. */
  maxReports: number;
  hasReportLimitOverride: boolean;
  tipTotals: Array<{ currency: string; label: string }>;
}

interface ProfileRow {
  id: string;
  email: string;
  telegram_linked_at: string | null;
  created_at: string | null;
}

async function summarize(supabase: SupabaseClient, profiles: ProfileRow[]): Promise<AdminUserSummary[]> {
  if (profiles.length === 0) return [];
  const ids = profiles.map((row) => row.id);

  const [{ data: overrides }, { data: reports }, { data: tips }] = await Promise.all([
    supabase.from("account_overrides").select("user_id, max_reports").in("user_id", ids),
    supabase.from("reports").select("user_id").in("user_id", ids),
    supabase.from("tips").select("user_id, amount, currency").in("user_id", ids),
  ]);

  const overrideByUser = new Map(
    ((overrides ?? []) as Array<{ user_id: string; max_reports: number }>).map((row) => [row.user_id, row.max_reports]),
  );
  const reportCounts = new Map<string, number>();
  for (const row of (reports ?? []) as Array<{ user_id: string }>) {
    reportCounts.set(row.user_id, (reportCounts.get(row.user_id) ?? 0) + 1);
  }
  const tipsByUser = new Map<string, Array<{ amount: number; currency: string }>>();
  for (const row of (tips ?? []) as Array<{ user_id: string; amount: number; currency: string }>) {
    const list = tipsByUser.get(row.user_id) ?? [];
    list.push(row);
    tipsByUser.set(row.user_id, list);
  }

  return profiles.map((row) => {
    const override = overrideByUser.get(row.id) ?? null;
    return {
      id: row.id,
      email: row.email,
      telegramLinked: Boolean(row.telegram_linked_at),
      createdAt: row.created_at,
      reportCount: reportCounts.get(row.id) ?? 0,
      maxReports: resolveReportLimit(override),
      hasReportLimitOverride: override !== null,
      tipTotals: sumByCurrency(tipsByUser.get(row.id) ?? []).map((total) => ({
        currency: total.currency,
        label: formatMoneyMinorUnits(total.amount, total.currency),
      })),
    };
  });
}

export async function listAdminUsers(
  supabase: SupabaseClient,
  options: { search?: string; limit?: number; offset?: number } = {},
): Promise<{ users: AdminUserSummary[]; total: number }> {
  const limit = options.limit ?? 50;
  const offset = options.offset ?? 0;
  const search = options.search?.trim();

  let query = supabase
    .from("profiles")
    .select("id, email, telegram_linked_at, created_at", { count: "exact" })
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);

  if (search) {
    query = query.ilike("email", `%${search}%`);
  }

  const { data, count, error } = await query;
  if (error) throw error;

  const users = await summarize(supabase, (data ?? []) as ProfileRow[]);
  return { users, total: count ?? users.length };
}

export async function getAdminUserDetail(
  supabase: SupabaseClient,
  userId: string,
): Promise<AdminUserSummary | null> {
  const { data: row, error } = await supabase
    .from("profiles")
    .select("id, email, telegram_linked_at, created_at")
    .eq("id", userId)
    .maybeSingle();

  if (error) throw error;
  if (!row) return null;
  const [summary] = await summarize(supabase, [row as ProfileRow]);
  return summary ?? null;
}
