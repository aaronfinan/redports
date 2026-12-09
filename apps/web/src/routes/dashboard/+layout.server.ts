import { resolveTipCurrency } from "$lib/server/pricing-locale";
import { getReportUsage } from "$lib/server/reports";
import { loadTipSummary } from "$lib/server/tips";
import type { LayoutServerLoad } from "./$types";

export const load: LayoutServerLoad = async ({ locals, request }) => {
  const user = locals.user!;

  // No channel gate: delivery is chosen per report.
  const { data: profile } = await locals.supabase
    .from("profiles")
    .select("telegram_username, telegram_linked_at, is_admin")
    .eq("id", user.id)
    .single();

  const isAdmin = Boolean(profile?.is_admin);

  const [usage, tips] = await Promise.all([
    getReportUsage(locals.supabase, user.id),
    loadTipSummary(locals.supabase, user.id, { historyLimit: 1 }),
  ]);

  const tipCurrency = resolveTipCurrency({
    lastTipCurrency: tips.lastTipCurrency,
    preferred: locals.pricingCurrency,
    country: (request as Request & { cf?: { country?: string } }).cf?.country,
  });

  return {
    userId: user.id,
    email: user.email ?? "",
    telegramUsername: (profile?.telegram_username as string | null) ?? null,
    telegramLinkedAt: (profile?.telegram_linked_at as string | null) ?? null,
    usage,
    tipCurrency,
    hasTipped: tips.hasTipped,
    isAdmin,
  };
};
