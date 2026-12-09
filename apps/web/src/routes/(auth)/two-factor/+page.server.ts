import { fail, redirect } from "@sveltejs/kit";
import {
  BACKUP_CODE_RESET_PATH,
  needsTwoFactorStepUp,
  parseTotpCode,
  sanitizeLocalRedirect,
  verifiedFactorOfType,
} from "$lib/server/auth";
import { redeemBackupCode } from "$lib/server/backup-codes";
import { requireEnv } from "$lib/server/env";
import {
  isUuid,
  parseCredentialJson,
  startPasskeyChallenge,
  verifyPasskey,
  type GoTrueContext,
} from "$lib/server/passkeys";
import { createAdminClient } from "$lib/server/supabase-admin";
import type { Actions, PageServerLoad, RequestEvent } from "./$types";

/**
 * Second step of sign-in for accounts with two-factor sign-in (and for
 * admin pages, which need it). Everything goes through the server: the
 * authenticator code with mfa.challengeAndVerify, a passkey with the
 * challenge/verify requests in $lib/server/passkeys, and a backup code with
 * the service role (which turns two-factor sign-in off; see
 * $lib/server/backup-codes). The SSR client writes the new session cookies.
 */
export const load: PageServerLoad = async ({ locals, url }) => {
  const redirectTo = sanitizeLocalRedirect(url.searchParams.get("redirectTo"));
  if (!locals.session) {
    redirect(303, `/login?redirectTo=${encodeURIComponent(redirectTo)}`);
  }
  // Nothing to do: no second factor, or it was already used.
  if (!needsTwoFactorStepUp(locals.session, locals.user)) {
    redirect(303, redirectTo);
  }
  return {
    redirectTo,
    userId: locals.user!.id,
    hasTotp: Boolean(verifiedFactorOfType(locals.user, "totp")),
    hasPasskey: Boolean(verifiedFactorOfType(locals.user, "webauthn")),
  };
};

/** Form target, or straight on when there's nothing left to do. */
async function stepUpContext({ request, locals, url }: RequestEvent) {
  const form = await request.formData();
  const redirectTo = sanitizeLocalRedirect(
    String(form.get("redirectTo") ?? "") || url.searchParams.get("redirectTo"),
  );
  if (!locals.session || !locals.user) {
    redirect(303, `/login?redirectTo=${encodeURIComponent(redirectTo)}`);
  }
  if (!needsTwoFactorStepUp(locals.session, locals.user)) {
    redirect(303, redirectTo);
  }
  return { form, redirectTo, session: locals.session, user: locals.user };
}

function goTrueContext(event: RequestEvent, accessToken: string): GoTrueContext {
  const { url, anonKey } = event.locals.supabaseAuth;
  return { supabaseUrl: url, anonKey, accessToken, origin: event.url.origin };
}

const TOO_MANY = "Too many attempts. Wait a few minutes, then try again.";

export const actions: Actions = {
  default: async (event) => {
    const { form, redirectTo, user } = await stepUpContext(event);

    const code = parseTotpCode(form.get("code"));
    if (!code) {
      return fail(400, { error: "Enter the 6-digit code." });
    }

    // The factor comes from the account, never from the form.
    const factor = verifiedFactorOfType(user, "totp");
    if (!factor) {
      return fail(400, { error: "No authenticator app on this account." });
    }

    const { error } = await event.locals.supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
    if (error) {
      if (error.status === 429) return fail(429, { error: TOO_MANY });
      return fail(400, { error: "Code not accepted. Try the newest one from the authenticator app." });
    }

    redirect(303, redirectTo);
  },

  /** Passkey, step 1: the options for navigator.credentials.get. */
  passkeyChallenge: async (event) => {
    const { session, user } = await stepUpContext(event);
    const factor = verifiedFactorOfType(user, "webauthn");
    if (!factor) return fail(400, { passkeyError: "No passkey on this account." });

    const result = await startPasskeyChallenge(
      goTrueContext(event, session.access_token),
      factor.id,
      user.email ?? "Redports",
    );
    if (!result.ok || result.ceremony !== "request") {
      if (!result.ok && result.status === 429) return fail(429, { passkeyError: TOO_MANY });
      console.error(`Passkey challenge failed (${result.ok ? "ceremony" : (result.code ?? result.status)}).`);
      return fail(400, { passkeyError: "Couldn't start the passkey check. Try again." });
    }
    return {
      passkeyRequest: {
        factorId: result.factorId,
        challengeId: result.challengeId,
        publicKey: result.publicKey,
      },
    };
  },

  /** Passkey, step 2: Supabase Auth checks the signed challenge; success is an AAL2 session. */
  passkeyVerify: async (event) => {
    const { form, redirectTo, session, user } = await stepUpContext(event);
    const factorId = String(form.get("factorId") ?? "");
    const challengeId = String(form.get("challengeId") ?? "");
    const factor = verifiedFactorOfType(user, "webauthn");
    const credential = parseCredentialJson(form.get("credential"), "request");
    if (!factor || factor.id !== factorId || !isUuid(challengeId) || !credential) {
      return fail(400, { passkeyError: "Passkey not accepted. Try again." });
    }

    const result = await verifyPasskey(
      goTrueContext(event, session.access_token),
      { factorId, challengeId, ceremony: "request", credential },
    );
    if (!result.ok) {
      if (result.status === 429) return fail(429, { passkeyError: TOO_MANY });
      return fail(400, { passkeyError: "Passkey not accepted. Try again." });
    }

    const { error } = await event.locals.supabase.auth.setSession({
      access_token: result.access_token,
      refresh_token: result.refresh_token,
    });
    if (error) {
      console.error(`Passkey session save failed (${error.code ?? "unknown"}).`);
      return fail(400, { passkeyError: "Passkey not accepted. Try again." });
    }

    redirect(303, redirectTo);
  },

  /**
   * A backup code instead of the second factor. Supabase can't raise the
   * session to AAL2 without the factor, so this turns two-factor sign-in off
   * (removing the factors with the admin API) and sends the person to the
   * account page to set it up again. Their AAL1 session is enough from then
   * on: with no verified factor, neither the hooks guard nor
   * session_meets_mfa asks for more.
   */
  backupCode: async (event) => {
    const { form, user } = await stepUpContext(event);
    const env = requireEnv(["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);

    const result = await redeemBackupCode({
      admin: createAdminClient(env),
      userId: user.id,
      input: form.get("backupCode"),
    });

    switch (result.kind) {
      case "invalid":
        return fail(400, { backupError: "Enter a 10-character backup code." });
      case "rate_limited":
        return fail(429, { backupError: TOO_MANY });
      case "not_accepted":
        return fail(400, { backupError: "Backup code not accepted. Each code works once." });
      case "error":
        return fail(500, { backupError: "Couldn't check the backup code. Try again." });
      case "reset":
        redirect(303, BACKUP_CODE_RESET_PATH);
    }
  },
};
