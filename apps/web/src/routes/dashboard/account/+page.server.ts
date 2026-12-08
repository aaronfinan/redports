import { fail } from "@sveltejs/kit";
import { passwordResetEmailRedirectTo } from "$lib/server/auth";
import { requireEnv } from "$lib/server/env";
import { createAdminClient } from "$lib/server/supabase-admin";
import { unlinkTelegramAccount } from "$lib/server/telegram";
import { loadTipSummary } from "$lib/server/tips";
import type { Actions, PageServerLoad } from "./$types";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PushDevice {
  id: string;
  device_label: string | null;
  created_at: string;
  last_success_at: string | null;
}

export const load: PageServerLoad = async ({ locals }) => {
  const userId = locals.user!.id;
  const [tips, devices, prefs, telegramReports] = await Promise.all([
    loadTipSummary(locals.supabase, userId, { historyLimit: 24 }),
    // RLS: own rows; the column grant only exposes these four.
    locals.supabase
      .from("push_subscriptions")
      .select("id, device_label, created_at, last_success_at")
      .order("created_at", { ascending: false }),
    locals.supabase.from("profiles").select("notify_show_sold, notify_show_gross").eq("id", userId).maybeSingle(),
    locals.supabase
      .from("reports")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("telegram_enabled", true),
  ]);

  return {
    tips,
    devices: (devices.data ?? []) as PushDevice[],
    notifyShowSold: prefs.data?.notify_show_sold !== false,
    notifyShowGross: prefs.data?.notify_show_gross !== false,
    telegramReportCount: telegramReports.count ?? 0,
  };
};

export const actions: Actions = {
  /** Account → Notifications: what push and Telegram text may show on lock screens. */
  notificationContent: async ({ request, locals }) => {
    const form = await request.formData();
    const showSold = form.get("showSold") === "on";
    const showGross = form.get("showGross") === "on";
    const { error } = await locals.supabase
      .from("profiles")
      .update({ notify_show_sold: showSold, notify_show_gross: showGross })
      .eq("id", locals.user!.id);
    if (error) {
      console.error(`Notification settings update failed (${error.code ?? "unknown"}).`);
      return fail(400, { contentError: "Couldn't save. Try again." });
    }
    return { contentSaved: true };
  },

  /** Removes another device's push subscription (RLS: own rows only). */
  removeDevice: async ({ request, locals }) => {
    const form = await request.formData();
    const id = String(form.get("id") ?? "");
    if (!UUID_PATTERN.test(id)) return fail(400, { deviceError: "Device not found." });
    // No user_id filter: browsers can't read that column; RLS limits the delete to own rows.
    const { error } = await locals.supabase.from("push_subscriptions").delete().eq("id", id);
    if (error) {
      console.error(`Device removal failed (${error.code ?? "unknown"}).`);
      return fail(400, { deviceError: "Couldn't remove that device. Try again." });
    }
    return { deviceRemoved: true };
  },

  resetPassword: async ({ locals, url, platform }) => {
    const email = locals.user!.email;
    if (!email) {
      return fail(400, { resetError: "No email address on this account." });
    }

    // Sent through the service-role client: the person is already signed in
    // and the email only goes to their own address, so this form needs no
    // CAPTCHA (Supabase skips the check for service-role requests). The
    // recovery email links to /auth/confirm, which sends them on to
    // /reset-password, the same as the forgot-password flow.
    const env = requireEnv(platform, ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);
    const { error } = await createAdminClient(env).auth.resetPasswordForEmail(email, {
      redirectTo: passwordResetEmailRedirectTo(url.origin),
    });

    if (error) {
      console.error("Password reset email failed:", error.name);
      return fail(400, { resetError: "Couldn't send the reset email. Try again in a few minutes." });
    }

    return { resetEmailSent: true, email };
  },

  /**
   * Account → Telegram: disconnect this account's chat. Reports keep their
   * Telegram setting and show "Telegram not connected" until it's linked
   * again (the link panel works whenever the account isn't linked).
   */
  disconnectTelegram: async ({ locals, platform }) => {
    const env = requireEnv(platform, [
      "TELEGRAM_BOT_TOKEN",
      "PUBLIC_SITE_URL",
      "SUPABASE_URL",
      "SUPABASE_SERVICE_ROLE_KEY",
    ]);
    const result = await unlinkTelegramAccount(createAdminClient(env), env, locals.user!.id);
    if (!result.ok) return fail(400, { telegramError: result.error });
    return { telegramDisconnected: true };
  },
};
