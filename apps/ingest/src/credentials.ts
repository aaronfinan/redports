import { decryptSecret, encryptSecret, isLegacyCiphertext } from "@redports/core";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Env } from "./env";

/**
 * Decrypts a report's stored Red61 password, bound to the report id (v2
 * ciphertext). A legacy (unbound) ciphertext still decrypts, and is then
 * re-encrypted as v2 and written back. The write-back is best effort: a
 * failure is logged and the caller carries on with the password.
 *
 * Throws only when the stored value can't be decrypted.
 */
export async function decryptReportPassword(
  supabase: SupabaseClient,
  env: Pick<Env, "CRED_ENCRYPTION_KEY">,
  report: { id: string; red61_password_encrypted: string },
): Promise<string> {
  const stored = report.red61_password_encrypted;
  const password = await decryptSecret(stored, env.CRED_ENCRYPTION_KEY, report.id);
  if (isLegacyCiphertext(stored)) {
    await upgradeLegacyCiphertext(supabase, env, report.id, stored, password);
  }
  return password;
}

async function upgradeLegacyCiphertext(
  supabase: SupabaseClient,
  env: Pick<Env, "CRED_ENCRYPTION_KEY">,
  reportId: string,
  stored: string,
  password: string,
): Promise<void> {
  try {
    const upgraded = await encryptSecret(password, env.CRED_ENCRYPTION_KEY, reportId);
    const { error } = await supabase
      .from("reports")
      .update({ red61_password_encrypted: upgraded })
      .eq("id", reportId)
      // Only if nobody has changed the password since we read it.
      .eq("red61_password_encrypted", stored)
      // A changed password clears credentials_invalid_at (enforce_report_user_writes);
      // this is the same password, so never re-enable a rejected one.
      .is("credentials_invalid_at", null);
    if (error) {
      console.warn(`Report ${reportId}: couldn't upgrade the stored password (${error.code ?? "unknown"}).`);
    }
  } catch (err) {
    console.warn(
      `Report ${reportId}: couldn't upgrade the stored password (${err instanceof Error ? err.name : "unknown"}).`,
    );
  }
}
