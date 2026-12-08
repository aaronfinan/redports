/**
 * Fair-use cap. Redports is free, with a limit on reports per account so a
 * single account can't drive unlimited Red61 traffic. Admins can raise it
 * per account (account_overrides.max_reports).
 *
 * The database enforces the same default in enforce_report_user_writes
 * (supabase/migrations); keep the two in step.
 */
export const DEFAULT_REPORT_LIMIT = 10;

/** Highest limit an admin can set. Matches the check constraint on account_overrides. */
export const MAX_REPORT_LIMIT_OVERRIDE = 1000;

export const SUPPORT_EMAIL = "support@redports.app";

export function resolveReportLimit(override: number | null | undefined): number {
  return typeof override === "number" && Number.isInteger(override) && override > 0
    ? override
    : DEFAULT_REPORT_LIMIT;
}

export function isAtReportLimit(reportCount: number, limit: number): boolean {
  return reportCount >= limit;
}

export function reportLimitMessage(limit: number): string {
  return `Limit of ${limit} reports reached. Need more? Get in touch.`;
}

export function moreReportsMailto(): string {
  return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("More reports on Redports")}`;
}

export type ReportLimitInput = { ok: true; maxReports: number } | { ok: false; error: string };

/** Validates the admin "Report limit" field. */
export function parseReportLimitInput(value: unknown): ReportLimitInput {
  const text = typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
  if (!/^\d{1,4}$/.test(text)) {
    return { ok: false, error: "Enter the report limit as a whole number." };
  }
  const maxReports = Number(text);
  if (maxReports < 1 || maxReports > MAX_REPORT_LIMIT_OVERRIDE) {
    return { ok: false, error: `Report limit must be between 1 and ${MAX_REPORT_LIMIT_OVERRIDE}.` };
  }
  return { ok: true, maxReports };
}
