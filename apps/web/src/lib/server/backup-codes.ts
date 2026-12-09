import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Two-factor backup codes (supabase/migrations/0006_two_factor_recovery.sql).
 *
 * Made when someone turns on two-factor sign-in and shown once. Only a
 * SHA-256 hash of each is stored, in a service-role-only table. A code
 * can't raise a session to AAL2 (Supabase only does that with the factor
 * itself), so redeeming one removes the account's factors and turns
 * two-factor sign-in off; the person then sets it up again.
 */

export const BACKUP_CODE_COUNT = 10;
export const BACKUP_CODE_LENGTH = 10;
/** No 0/o, 1/l/i: easy to read back from paper. 31 characters, about 49.5 bits per code. */
export const BACKUP_CODE_ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz";

/** Redeem attempts per account (claim_two_factor_backup_code_attempt). */
export const BACKUP_CODE_MAX_ATTEMPTS = 5;
export const BACKUP_CODE_WINDOW_SECONDS = 15 * 60;

type AdminClient = Pick<SupabaseClient, "from" | "rpc">;
type AdminAuthClient = AdminClient & {
  auth: {
    admin: {
      mfa: Pick<SupabaseClient["auth"]["admin"]["mfa"], "listFactors" | "deleteFactor">;
    };
  };
};

/** `abcde-fghij`: easier to copy by hand. */
export function formatBackupCode(code: string): string {
  const half = Math.ceil(code.length / 2);
  return `${code.slice(0, half)}-${code.slice(half)}`;
}

/**
 * New random codes, formatted. Rejection sampling keeps every character
 * equally likely (248 = 31 × 8 is the largest multiple below 256).
 */
export function generateBackupCodes(
  count = BACKUP_CODE_COUNT,
  randomBytes: (length: number) => Uint8Array = (length) => crypto.getRandomValues(new Uint8Array(length)),
): string[] {
  const limit = Math.floor(256 / BACKUP_CODE_ALPHABET.length) * BACKUP_CODE_ALPHABET.length;
  const codes = new Set<string>();
  while (codes.size < count) {
    let code = "";
    while (code.length < BACKUP_CODE_LENGTH) {
      for (const byte of randomBytes(BACKUP_CODE_LENGTH * 2)) {
        if (byte >= limit) continue;
        code += BACKUP_CODE_ALPHABET[byte % BACKUP_CODE_ALPHABET.length];
        if (code.length === BACKUP_CODE_LENGTH) break;
      }
    }
    codes.add(code);
  }
  return [...codes].map(formatBackupCode);
}

/** Lower case, dashes and spaces ignored. Null unless it could be a code. */
export function normalizeBackupCode(value: FormDataEntryValue | null): string | null {
  const code = String(value ?? "")
    .toLowerCase()
    .replace(/[\s-]+/g, "");
  if (code.length !== BACKUP_CODE_LENGTH) return null;
  for (const char of code) {
    if (!BACKUP_CODE_ALPHABET.includes(char)) return null;
  }
  return code;
}

/** Hex SHA-256 of "<user id>:<code>"; `code` is a normalised code. */
export async function hashBackupCode(userId: string, code: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${userId}:${code}`));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Makes a new set, replacing any old one. The codes go back to show once. */
export async function issueBackupCodes(
  admin: AdminClient,
  userId: string,
): Promise<{ ok: true; codes: string[] } | { ok: false }> {
  const codes = generateBackupCodes();
  const hashes = await Promise.all(codes.map((code) => hashBackupCode(userId, normalizeBackupCode(code)!)));
  const { data, error } = await admin.rpc("replace_two_factor_backup_codes", {
    p_user_id: userId,
    p_code_hashes: hashes,
  });
  if (error || data !== codes.length) {
    console.error(`Backup code issue failed (${error?.code ?? "count"}).`);
    return { ok: false };
  }
  return { ok: true, codes };
}

/** Unused codes left, or null when the count couldn't be read. */
export async function countUnusedBackupCodes(admin: AdminClient, userId: string): Promise<number | null> {
  const { count, error } = await admin
    .from("two_factor_backup_codes")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .is("used_at", null);
  if (error) {
    console.error(`Backup code count failed (${error.code ?? "unknown"}).`);
    return null;
  }
  return count ?? 0;
}

export async function deleteBackupCodes(admin: AdminClient, userId: string): Promise<boolean> {
  const { error } = await admin.from("two_factor_backup_codes").delete().eq("user_id", userId);
  if (error) {
    console.error(`Backup code delete failed (${error.code ?? "unknown"}).`);
    return false;
  }
  return true;
}

/** Removes every second factor on the account (verified or not) with the admin API. */
export async function removeAllSecondFactors(admin: AdminAuthClient, userId: string): Promise<boolean> {
  const { data, error } = await admin.auth.admin.mfa.listFactors({ userId });
  if (error || !data) {
    console.error(`Admin factor list failed (${error?.code ?? "unknown"}).`);
    return false;
  }
  for (const factor of data.factors) {
    const { error: deleteError } = await admin.auth.admin.mfa.deleteFactor({ id: factor.id, userId });
    if (deleteError) {
      console.error(`Admin factor delete failed (${deleteError.code ?? "unknown"}).`);
      return false;
    }
  }
  return true;
}

export type BackupCodeRedeemResult =
  | { kind: "invalid" }
  | { kind: "rate_limited"; retryAfterSeconds: number }
  | { kind: "not_accepted" }
  | { kind: "error" }
  | { kind: "reset" };

/**
 * Uses a backup code in place of the second factor: claims an attempt,
 * marks the code used (atomically, so it can't be used twice), then removes
 * the account's factors and the rest of its codes. The session stays at
 * AAL1, which is enough once no verified factor is left (needsTwoFactorStepUp
 * and session_meets_mfa both look at the current factor list).
 *
 * If the factors can't be removed the code is put back, so a Supabase
 * outage doesn't cost the person a code.
 */
export async function redeemBackupCode(options: {
  admin: AdminAuthClient;
  userId: string;
  input: FormDataEntryValue | null;
}): Promise<BackupCodeRedeemResult> {
  const { admin, userId } = options;
  const code = normalizeBackupCode(options.input);
  if (!code) return { kind: "invalid" };

  const { data: wait, error: claimError } = await admin.rpc("claim_two_factor_backup_code_attempt", {
    p_user_id: userId,
    p_max_attempts: BACKUP_CODE_MAX_ATTEMPTS,
    p_window_seconds: BACKUP_CODE_WINDOW_SECONDS,
  });
  if (claimError) {
    console.error(`Backup code attempt claim failed (${claimError.code ?? "unknown"}).`);
    return { kind: "error" };
  }
  if (typeof wait !== "number" || wait > 0) {
    return { kind: "rate_limited", retryAfterSeconds: typeof wait === "number" ? wait : BACKUP_CODE_WINDOW_SECONDS };
  }

  const { data: codeId, error: redeemError } = await admin.rpc("redeem_two_factor_backup_code", {
    p_user_id: userId,
    p_code_hash: await hashBackupCode(userId, code),
  });
  if (redeemError) {
    console.error(`Backup code redeem failed (${redeemError.code ?? "unknown"}).`);
    return { kind: "error" };
  }
  if (codeId === null || codeId === undefined) return { kind: "not_accepted" };

  if (!(await removeAllSecondFactors(admin, userId))) {
    const { error: restoreError } = await admin
      .from("two_factor_backup_codes")
      .update({ used_at: null })
      .eq("id", codeId)
      .eq("user_id", userId);
    if (restoreError) console.error(`Backup code restore failed (${restoreError.code ?? "unknown"}).`);
    return { kind: "error" };
  }

  // A failure here leaves unusable rows (no factor to stand in for); the
  // next setup replaces them.
  await deleteBackupCodes(admin, userId);
  return { kind: "reset" };
}
