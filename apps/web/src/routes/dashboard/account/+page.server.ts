import { fail } from "@sveltejs/kit";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  accessTokenAal,
  hasVerifiedFactor,
  parseTotpCode,
  passwordResetEmailRedirectTo,
} from "$lib/server/auth";
import { countUnusedBackupCodes, deleteBackupCodes, issueBackupCodes } from "$lib/server/backup-codes";
import { requireEnv } from "$lib/server/env";
import {
  isUuid,
  parseCredentialJson,
  parsePasskeyName,
  startPasskeyChallenge,
  verifyPasskey,
  type GoTrueContext,
} from "$lib/server/passkeys";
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

/** One account-page reset email per user per 10 minutes (claim_password_reset_email). */
const PASSWORD_RESET_EMAIL_INTERVAL_SECONDS = 600;

export interface TwoFactorFactor {
  id: string;
  created_at: string;
}

export interface PasskeyFactor extends TwoFactorFactor {
  name: string;
}

function adminFrom() {
  return createAdminClient(requireEnv(["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]));
}

function goTrueContext(locals: App.Locals, origin: string): GoTrueContext {
  const { url, anonKey } = locals.supabaseAuth;
  return { supabaseUrl: url, anonKey, accessToken: locals.session!.access_token, origin };
}

/**
 * The first second factor on an account comes with a new set of backup
 * codes, shown once. Later factors keep the existing set.
 */
async function backupCodesForFirstFactor(
  userId: string,
  hadFactorBefore: boolean,
): Promise<{ backupCodes?: string[]; backupCodesError?: string }> {
  if (hadFactorBefore) return {};
  const issued = await issueBackupCodes(adminFrom(), userId);
  return issued.ok
    ? { backupCodes: issued.codes }
    : { backupCodesError: "Backup codes couldn't be made. Use Make new backup codes." };
}

/**
 * Removes one of the account's own verified factors. Supabase only allows
 * this from an AAL2 session. Once no factor is left, the backup codes go
 * too: two-factor sign-in is off.
 */
async function removeFactor(
  supabase: SupabaseClient,
  user: App.Locals["user"],
  factorId: string,
  type: "totp" | "webauthn",
) {
  const owned = (user?.factors ?? []).some(
    (factor) => factor.id === factorId && factor.factor_type === type && factor.status === "verified",
  );
  if (!user || !isUuid(factorId) || !owned) {
    return fail(400, { twoFactorError: type === "totp" ? "Authenticator app not found." : "Passkey not found." });
  }

  const { error } = await supabase.auth.mfa.unenroll({ factorId });
  if (error) {
    console.error(`Factor unenrol failed (${error.code ?? "unknown"}).`);
    return fail(400, {
      twoFactorError: type === "totp" ? "Couldn't remove the authenticator app. Try again." : "Couldn't remove the passkey. Try again.",
    });
  }

  // From getUser() at the start of this request, less the one just removed.
  const stillOn = (user.factors ?? []).some((factor) => factor.status === "verified" && factor.id !== factorId);
  if (!stillOn) {
    await deleteBackupCodes(adminFrom(), user.id);
    return { twoFactorDisabled: true };
  }
  return { factorRemoved: type };
}

export const load: PageServerLoad = async ({ locals, url }) => {
  const userId = locals.user!.id;
  const [tips, devices, prefs, telegramReports, factors] = await Promise.all([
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
    // Fresh from Supabase Auth (getUser), so a factor added a moment ago shows.
    locals.supabase.auth.mfa.listFactors(),
  ]);

  const totpFactors: TwoFactorFactor[] = (factors.data?.totp ?? []).map((factor) => ({
    id: factor.id,
    created_at: factor.created_at,
  }));
  const passkeyFactors: PasskeyFactor[] = (factors.data?.webauthn ?? []).map((factor) => ({
    id: factor.id,
    created_at: factor.created_at,
    name: factor.friendly_name || "Passkey",
  }));
  // Service-role table: only read when two-factor sign-in is on. A failed
  // read hides the count rather than the page.
  let backupCodesLeft: number | null = null;
  if (totpFactors.length + passkeyFactors.length > 0) {
    try {
      backupCodesLeft = await countUnusedBackupCodes(adminFrom(), userId);
    } catch (error) {
      console.error(`Backup code count failed (${error instanceof Error ? error.name : "unknown"}).`);
    }
  }

  return {
    tips,
    devices: (devices.data ?? []) as PushDevice[],
    notifyShowSold: prefs.data?.notify_show_sold !== false,
    notifyShowGross: prefs.data?.notify_show_gross !== false,
    telegramReportCount: telegramReports.count ?? 0,
    totpFactors,
    passkeyFactors,
    backupCodesLeft,
    twoFactorRequired: url.searchParams.get("twoFactor") === "required",
    twoFactorReset: url.searchParams.get("twoFactor") === "reset",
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

  resetPassword: async ({ locals, url }) => {
    const email = locals.user!.email;
    if (!email) {
      return fail(400, { resetError: "No email address on this account." });
    }

    const env = requireEnv(["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);
    const admin = createAdminClient(env);

    // One email per user per 10 minutes. Claimed atomically in the database,
    // so parallel requests can't each send one. Refuses on any error.
    const { data: claimed, error: claimError } = await admin.rpc("claim_password_reset_email", {
      p_user_id: locals.user!.id,
      p_interval_seconds: PASSWORD_RESET_EMAIL_INTERVAL_SECONDS,
    });
    if (claimError) {
      console.error(`Password reset claim failed (${claimError.code ?? "unknown"}).`);
      return fail(500, { resetError: "Couldn't send the reset email. Try again in a few minutes." });
    }
    if (claimed !== true) {
      return fail(429, { resetError: "A reset email was sent recently. Try again in a few minutes." });
    }

    // Sent through the service-role client: the person is already signed in
    // and the email only goes to their own address, so this form needs no
    // CAPTCHA (Supabase skips the check for service-role requests). The
    // recovery email links to /auth/confirm, which sends them on to
    // /reset-password, the same as the forgot-password flow.
    const { error } = await admin.auth.resetPasswordForEmail(email, {
      redirectTo: passwordResetEmailRedirectTo(url.origin),
    });

    if (error) {
      console.error("Password reset email failed:", error.name);
      return fail(400, { resetError: "Couldn't send the reset email. Try again in a few minutes." });
    }

    return { resetEmailSent: true, email };
  },

  /**
   * Account → Two-factor sign-in, step 1: start adding an authenticator app.
   * Any half-finished setup is removed first. The otpauth URI (shown as a QR
   * code in the browser) and the key only ever go to this user, on a
   * no-store page.
   */
  enrollTotp: async ({ locals }) => {
    const { data: existing, error: listError } = await locals.supabase.auth.mfa.listFactors();
    if (listError) return fail(400, { twoFactorError: "Couldn't start setup. Try again." });
    if (existing.totp.length > 0) return fail(400, { twoFactorError: "Two-factor sign-in is already on." });

    for (const factor of existing.all) {
      if (factor.factor_type === "totp" && factor.status === "unverified") {
        await locals.supabase.auth.mfa.unenroll({ factorId: factor.id });
      }
    }

    const { data, error } = await locals.supabase.auth.mfa.enroll({ factorType: "totp", issuer: "Redports" });
    if (error || !data || data.type !== "totp") {
      console.error(`TOTP enrol failed (${error?.code ?? "unknown"}).`);
      return fail(400, { twoFactorError: "Couldn't start setup. Try again." });
    }

    return { enroll: { factorId: data.id, uri: data.totp.uri, secret: data.totp.secret } };
  },

  /**
   * Step 2: check the first code. Success turns the factor on and upgrades
   * this session to AAL2; the SSR client saves the new session cookies.
   */
  verifyTotp: async ({ request, locals }) => {
    const form = await request.formData();
    const factorId = String(form.get("factorId") ?? "");
    if (!UUID_PATTERN.test(factorId)) return fail(400, { twoFactorError: "Start setup again." });
    const code = parseTotpCode(form.get("code"));
    if (!code) return fail(400, { twoFactorError: "Enter the 6-digit code.", factorId });

    const { error } = await locals.supabase.auth.mfa.challengeAndVerify({ factorId, code });
    if (error) {
      if (error.status === 429) {
        return fail(429, { twoFactorError: "Too many attempts. Wait a few minutes, then try again.", factorId });
      }
      return fail(400, {
        twoFactorError: "Code not accepted. Try the newest one from the authenticator app.",
        factorId,
      });
    }
    return {
      twoFactorEnabled: true,
      ...(await backupCodesForFirstFactor(locals.user!.id, hasVerifiedFactor(locals.user))),
    };
  },

  /** Removes the authenticator app (and the backup codes, if it was the last factor). */
  removeTotp: async ({ request, locals }) => {
    const form = await request.formData();
    return removeFactor(locals.supabase, locals.user, String(form.get("factorId") ?? ""), "totp");
  },

  /** Removes a passkey (and the backup codes, if it was the last factor). */
  removePasskey: async ({ request, locals }) => {
    const form = await request.formData();
    return removeFactor(locals.supabase, locals.user, String(form.get("factorId") ?? ""), "webauthn");
  },

  /**
   * Account → Two-factor sign-in → Make new backup codes. Replaces the old
   * set. Only with two-factor sign-in on and passed in this session (the
   * hooks guard already makes sure of that; checked again here).
   */
  regenerateBackupCodes: async ({ locals }) => {
    if (!hasVerifiedFactor(locals.user) || accessTokenAal(locals.session?.access_token) !== "aal2") {
      return fail(400, { twoFactorError: "Turn on two-factor sign-in first." });
    }
    const issued = await issueBackupCodes(adminFrom(), locals.user!.id);
    if (!issued.ok) return fail(500, { twoFactorError: "Couldn't make new backup codes. Try again." });
    return { backupCodes: issued.codes };
  },

  /**
   * Add a passkey, step 1: enrol an unverified WebAuthn factor and get the
   * options for navigator.credentials.create. Half-finished passkeys from
   * earlier tries are removed first (Supabase refuses a repeated name).
   */
  passkeyStart: async ({ request, locals, url }) => {
    const form = await request.formData();
    const name = parsePasskeyName(form.get("name"));
    if (!name) return fail(400, { passkeyError: "Give the passkey a name." });

    const { data: existing, error: listError } = await locals.supabase.auth.mfa.listFactors();
    if (listError) return fail(400, { passkeyError: "Couldn't start. Try again.", passkeyName: name });
    if (existing.all.some((factor) => factor.status === "verified" && factor.friendly_name === name)) {
      return fail(400, { passkeyError: "A passkey with that name is already added.", passkeyName: name });
    }
    for (const factor of existing.all) {
      if (factor.factor_type === "webauthn" && factor.status === "unverified") {
        await locals.supabase.auth.mfa.unenroll({ factorId: factor.id });
      }
    }

    const { data, error } = await locals.supabase.auth.mfa.enroll({ factorType: "webauthn", friendlyName: name });
    if (error || !data) {
      console.error(`Passkey enrol failed (${error?.code ?? "unknown"}).`);
      return fail(400, { passkeyError: "Couldn't start. Try again.", passkeyName: name });
    }

    const challenge = await startPasskeyChallenge(
      goTrueContext(locals, url.origin),
      data.id,
      locals.user!.email ?? name,
    );
    if (!challenge.ok || challenge.ceremony !== "create") {
      console.error(`Passkey challenge failed (${challenge.ok ? "ceremony" : (challenge.code ?? challenge.status)}).`);
      await locals.supabase.auth.mfa.unenroll({ factorId: data.id });
      return fail(400, { passkeyError: "Couldn't start. Try again.", passkeyName: name });
    }

    return {
      passkeyCreate: {
        factorId: challenge.factorId,
        challengeId: challenge.challengeId,
        publicKey: challenge.publicKey,
      },
    };
  },

  /**
   * Add a passkey, step 2: Supabase Auth checks the new credential, turns
   * the factor on and returns an AAL2 session, saved here with setSession.
   */
  passkeyFinish: async ({ request, locals, url }) => {
    const form = await request.formData();
    const factorId = String(form.get("factorId") ?? "");
    const challengeId = String(form.get("challengeId") ?? "");
    const credential = parseCredentialJson(form.get("credential"), "create");
    const pending = (locals.user?.factors ?? []).some(
      (factor) => factor.id === factorId && factor.factor_type === "webauthn" && factor.status === "unverified",
    );
    if (!pending || !isUuid(challengeId) || !credential) {
      return fail(400, { passkeyError: "Passkey not added. Try again." });
    }

    const result = await verifyPasskey(goTrueContext(locals, url.origin), {
      factorId,
      challengeId,
      ceremony: "create",
      credential,
    });
    if (!result.ok) {
      console.error(`Passkey verify failed (${result.code ?? result.status}).`);
      if (result.status === 429) {
        return fail(429, { passkeyError: "Too many attempts. Wait a few minutes, then try again." });
      }
      return fail(400, { passkeyError: "Passkey not added. Try again." });
    }

    const { error } = await locals.supabase.auth.setSession({
      access_token: result.access_token,
      refresh_token: result.refresh_token,
    });
    if (error) console.error(`Passkey session save failed (${error.code ?? "unknown"}).`);

    return {
      passkeyAdded: true,
      ...(await backupCodesForFirstFactor(locals.user!.id, hasVerifiedFactor(locals.user))),
    };
  },

  /**
   * Account → Telegram: disconnect this account's chat. Reports keep their
   * Telegram setting and show "Telegram not connected" until it's linked
   * again (the link panel works whenever the account isn't linked).
   */
  disconnectTelegram: async ({ locals }) => {
    const env = requireEnv([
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
