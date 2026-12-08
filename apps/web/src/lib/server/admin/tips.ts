import { formatMoneyMinorUnits, isActiveMonthlyTipStatus } from "@redports/core";
import type { SupabaseClient } from "@supabase/supabase-js";

export interface MonthlyTipTotalRow {
  /** "2026-12" */
  month: string;
  currency: string;
  count: number;
  amount: number;
  label: string;
}

/** Totals per calendar month (UTC) and currency, newest month first. Never mixes currencies. */
export function totalsByMonthAndCurrency(
  rows: Array<{ amount: number; currency: string; paid_at: string }>,
): MonthlyTipTotalRow[] {
  const totals = new Map<string, { month: string; currency: string; count: number; amount: number }>();
  for (const row of rows) {
    const month = row.paid_at.slice(0, 7);
    const currency = row.currency.toUpperCase();
    const key = `${month}|${currency}`;
    const entry = totals.get(key) ?? { month, currency, count: 0, amount: 0 };
    entry.count += 1;
    entry.amount += row.amount;
    totals.set(key, entry);
  }
  return [...totals.values()]
    .sort((a, b) => b.month.localeCompare(a.month) || a.currency.localeCompare(b.currency))
    .map((entry) => ({ ...entry, label: formatMoneyMinorUnits(entry.amount, entry.currency) }));
}

export async function loadTipsOverview(supabase: SupabaseClient, options: { months?: number } = {}) {
  const months = options.months ?? 12;
  const since = new Date();
  since.setUTCDate(1);
  since.setUTCHours(0, 0, 0, 0);
  since.setUTCMonth(since.getUTCMonth() - (months - 1));

  const [{ data: tips, error }, { data: monthly }] = await Promise.all([
    supabase.from("tips").select("amount, currency, paid_at").gte("paid_at", since.toISOString()),
    supabase.from("monthly_tips").select("status"),
  ]);
  if (error) throw error;

  const rows = (tips ?? []) as Array<{ amount: number; currency: string; paid_at: string }>;
  const monthlyTippers = ((monthly ?? []) as Array<{ status: string }>).filter((row) =>
    isActiveMonthlyTipStatus(row.status),
  ).length;

  return {
    since: since.toISOString(),
    byMonth: totalsByMonthAndCurrency(rows),
    monthlyTippers,
    tipCount: rows.length,
  };
}

export interface AdminTipRow {
  id: string;
  kind: "one_off" | "monthly";
  label: string;
  paidAt: string;
}

export async function loadUserTips(supabase: SupabaseClient, userId: string) {
  const [{ data: tips }, { data: monthly }] = await Promise.all([
    supabase
      .from("tips")
      .select("id, kind, amount, currency, paid_at")
      .eq("user_id", userId)
      .order("paid_at", { ascending: false })
      .limit(100),
    supabase
      .from("monthly_tips")
      .select("amount, currency, status, cancel_at_period_end, current_period_end, started_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false }),
  ]);

  const history: AdminTipRow[] = (
    (tips ?? []) as Array<{ id: string; kind: "one_off" | "monthly"; amount: number; currency: string; paid_at: string }>
  ).map((row) => ({
    id: row.id,
    kind: row.kind,
    label: formatMoneyMinorUnits(row.amount, row.currency),
    paidAt: row.paid_at,
  }));

  const monthlyTips = (
    (monthly ?? []) as Array<{
      amount: number;
      currency: string;
      status: string;
      cancel_at_period_end: boolean;
      current_period_end: string | null;
      started_at: string;
    }>
  ).map((row) => ({
    label: formatMoneyMinorUnits(row.amount, row.currency),
    status: row.status,
    active: isActiveMonthlyTipStatus(row.status),
    cancelAtPeriodEnd: row.cancel_at_period_end,
    currentPeriodEnd: row.current_period_end,
    startedAt: row.started_at,
  }));

  return { history, monthlyTips };
}
