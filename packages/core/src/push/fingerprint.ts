/**
 * Fingerprint of the last daily update sent, for "Only when sales change"
 * reports. A keyed HMAC, so the database alone reveals nothing;
 * someone who also had FINGERPRINT_KEY could recover the figures by guessing
 * (ticket counts are small numbers), so never describe it as unreadable to
 * Redports.
 *
 * Format: `v1:` + hex(HMAC-SHA256(key, "redports/daily-fp/v1|" + reportId +
 * "|" + totalSoldCount + "|" + grossMinorUnits)). The gross is converted to
 * integer pence/cents first so float formatting can't change the result. A
 * fingerprint with another version prefix counts as "changed".
 */

import { bytesToHex, hmacSha256, utf8 } from "./bytes.js";

export const FINGERPRINT_VERSION = "v1";
const DOMAIN = "redports/daily-fp/v1";

/** Gross amount in integer minor units (pence/cents). */
export function toMinorUnits(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  return Math.round(amount * 100);
}

export async function dailyFingerprint(
  key: string,
  reportId: string,
  totals: { totalSoldCount: number; totalGrossProfit: number },
): Promise<string> {
  if (!key || key.length < 16) throw new Error("FINGERPRINT_KEY is missing or too short.");
  const message = `${DOMAIN}|${reportId}|${Math.round(totals.totalSoldCount)}|${toMinorUnits(totals.totalGrossProfit)}`;
  const mac = await hmacSha256(utf8(key), utf8(message));
  return `${FINGERPRINT_VERSION}:${bytesToHex(mac)}`;
}

/** True when a stored fingerprint matches today's (same version, same value). */
export function fingerprintsMatch(stored: string | null | undefined, current: string): boolean {
  if (!stored || !stored.startsWith(`${FINGERPRINT_VERSION}:`)) return false;
  if (stored.length !== current.length) return false;
  let diff = 0;
  for (let i = 0; i < stored.length; i++) diff |= stored.charCodeAt(i) ^ current.charCodeAt(i);
  return diff === 0;
}
