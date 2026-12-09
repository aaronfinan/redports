import {
  decryptSecret,
  detectCurrency,
  encryptSecret,
  fetchRed61Report,
  isAtReportLimit,
  parseRed61Report,
  Red61FetchError,
  Red61ParseError,
  reportLimitMessage,
  resolveReportLimit,
  type CurrencyInfo,
  type PerformanceRow,
} from "@redports/core";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { LiveReport } from "$lib/live-report";

export interface ReportUsage {
  reportCount: number;
  activeReportCount: number;
  pausedReportCount: number;
  /** Fair-use cap: 10, or the admin override for this account. */
  maxReports: number;
  atLimit: boolean;
}

/** The account's report limit: an admin override, or the default of 10. */
export async function getReportLimit(supabase: SupabaseClient, userId: string): Promise<number> {
  const { data } = await supabase
    .from("account_overrides")
    .select("max_reports")
    .eq("user_id", userId)
    .maybeSingle();
  return resolveReportLimit((data?.max_reports as number | null | undefined) ?? null);
}

/** How many reports the user has against the fair-use cap. Paused reports count. */
export async function getReportUsage(supabase: SupabaseClient, userId: string): Promise<ReportUsage> {
  const [{ data: reports }, maxReports] = await Promise.all([
    supabase.from("reports").select("is_active").eq("user_id", userId),
    getReportLimit(supabase, userId),
  ]);

  const rows = (reports ?? []) as Array<{ is_active: boolean | null }>;
  const pausedReportCount = rows.filter((row) => row.is_active === false).length;
  const reportCount = rows.length;

  return {
    reportCount,
    activeReportCount: reportCount - pausedReportCount,
    pausedReportCount,
    maxReports,
    atLimit: isAtReportLimit(reportCount, maxReports),
  };
}

/** Matches the exception raised by enforce_report_user_writes. */
export function isReportLimitError(error: { message?: string; hint?: string } | null | undefined): boolean {
  return Boolean(error) && (error?.hint === "report_limit" || /report limit reached/i.test(error?.message ?? ""));
}

async function loadCurrencyOverrides(supabase: SupabaseClient): Promise<Map<string, CurrencyInfo>> {
  const { data } = await supabase.from("instances").select("hostname, currency_code, currency_symbol");
  const map = new Map<string, CurrencyInfo>();
  for (const row of data ?? []) {
    map.set(row.hostname, { code: row.currency_code, symbol: row.currency_symbol });
  }
  return map;
}

export class ReportValidationError extends Error {}

export interface ValidatedRed61Report {
  numEvents: number;
  numVenues: number;
  totalSoldCount: number;
  totalGrossProfit: number;
  performances: PerformanceRow[];
  currency: CurrencyInfo;
}

/** Fetches and parses a Red61 report to validate credentials + compute counts before saving. */
export async function validateRed61Report(
  supabase: SupabaseClient,
  input: { shareableLink: string; username: string; password: string },
): Promise<ValidatedRed61Report> {
  let html: string;
  try {
    html = await fetchRed61Report(input.shareableLink, input.username, input.password);
  } catch (error) {
    if (error instanceof Red61FetchError) {
      const reason =
        error.status === 401 || error.status === 403
          ? "Red61 rejected the username/password."
          : `Could not reach Red61 (${error.message}).`;
      throw new ReportValidationError(reason);
    }
    throw new ReportValidationError("Could not reach Red61. Please try again.");
  }

  try {
    const parsed = parseRed61Report(html);
    const overrides = await loadCurrencyOverrides(supabase);
    const currency = detectCurrency(input.shareableLink, overrides);
    return {
      numEvents: parsed.eventCount,
      numVenues: parsed.venueCount,
      totalSoldCount: parsed.totalSoldCount,
      totalGrossProfit: parsed.totalGrossProfit,
      performances: parsed.performances,
      currency,
    };
  } catch (error) {
    if (error instanceof Red61ParseError) {
      throw new ReportValidationError(
        "That link didn't look like a Full Sales report. Double-check the shareable link.",
      );
    }
    throw error;
  }
}

export interface CreateReportInput {
  name: string;
  shareableLink: string;
  username: string;
  password: string;
  /** Starting schedule for step 2 (the browser's timezone). Daily updates start off. */
  dailyUpdateTime: string;
  dailyUpdateTimeZone: string;
}

/** Red61 checks allowed per account when adding reports, per window. */
export const REPORT_ADD_ATTEMPTS = 5;
export const REPORT_ADD_WINDOW_SECONDS = 10 * 60;

export type ReportAddClaim = { ok: true } | { ok: false; retryAfterSeconds: number };

/**
 * Claims one of the account's add-report attempts: each one checks a
 * password with Red61, so without a limit the form could be used to guess
 * shareable link passwords. One call to claim_report_add_attempt, which
 * counts and records the attempt under a per-user lock. Service-role client.
 */
export async function claimReportAddAttempt(admin: SupabaseClient, userId: string): Promise<ReportAddClaim> {
  const { data, error } = await admin.rpc("claim_report_add_attempt", {
    p_user_id: userId,
    p_max_attempts: REPORT_ADD_ATTEMPTS,
    p_window_seconds: REPORT_ADD_WINDOW_SECONDS,
  });
  if (error || data === null || data === undefined) {
    // Fail closed: without the limit the form is a password oracle.
    console.error(`Report add attempt claim failed (${error?.code ?? "no result"})`);
    return { ok: false, retryAfterSeconds: 60 };
  }
  const wait = Number(data);
  if (!Number.isFinite(wait) || wait <= 0) return { ok: true };
  return { ok: false, retryAfterSeconds: Math.min(Math.ceil(wait), REPORT_ADD_WINDOW_SECONDS) };
}

export function tooManyReportAttemptsMessage(retryAfterSeconds: number): string {
  const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return `Too many tries. Wait ${minutes} ${minutes === 1 ? "minute" : "minutes"}, then try again.`;
}

/**
 * Step 1 of report creation: validates the Red61 details and saves the
 * report with both channels off and daily updates off. Step 2 is the report
 * page's Delivery card.
 *
 * Each call claims an add attempt (5 per account per 10 minutes) before
 * Red61 is contacted. The row is inserted through `writeClient` (the
 * service-role client) only after Red61 accepted the details: users can't
 * insert reports themselves. The report-cap trigger still applies to that
 * insert. The id is chosen here so the password can be encrypted bound to
 * it.
 */
export async function createReport(
  supabase: SupabaseClient,
  userId: string,
  credentialEncryptionKey: string,
  input: CreateReportInput,
  options: { writeClient: SupabaseClient; now?: () => Date; newId?: () => string },
): Promise<
  | { ok: true; id: string }
  | { ok: false; error: string; limitExceeded?: boolean; rateLimited?: boolean }
> {
  const admin = options.writeClient;

  // Checked first for a friendly message; the database enforces it too.
  const usage = await getReportUsage(supabase, userId);
  if (usage.atLimit) {
    return { ok: false, limitExceeded: true, error: reportLimitMessage(usage.maxReports) };
  }

  const claim = await claimReportAddAttempt(admin, userId);
  if (!claim.ok) {
    return { ok: false, rateLimited: true, error: tooManyReportAttemptsMessage(claim.retryAfterSeconds) };
  }

  let validated: ValidatedRed61Report;
  try {
    validated = await validateRed61Report(supabase, input);
  } catch (error) {
    if (error instanceof ReportValidationError) return { ok: false, error: error.message };
    throw error;
  }

  const reportId = (options.newId ?? (() => crypto.randomUUID()))();
  const encryptedPassword = await encryptSecret(input.password, credentialEncryptionKey, reportId);

  // Red61 has just been fetched, which counts toward the live limit. No
  // figures are stored; the report page fetches them live.
  const checkedAt = (options.now ?? (() => new Date()))().toISOString();

  const { data, error } = await admin
    .from("reports")
    .insert({
      id: reportId,
      user_id: userId,
      name: input.name,
      shareable_link: input.shareableLink,
      red61_username: input.username,
      red61_password_encrypted: encryptedPassword,
      daily_updates: false,
      push_enabled: false,
      telegram_enabled: false,
      daily_update_time: input.dailyUpdateTime,
      daily_update_timezone: input.dailyUpdateTimeZone,
      num_events: validated.numEvents,
      num_venues: validated.numVenues,
      is_active: true,
      currency_code: validated.currency.code,
      currency_symbol: validated.currency.symbol,
      last_checked_at: checkedAt,
    })
    .select("id")
    .single();

  if (error || !data) {
    if (isReportLimitError(error)) {
      return { ok: false, limitExceeded: true, error: reportLimitMessage(usage.maxReports) };
    }
    console.error(`Report insert failed (${error?.code ?? "no row"})`);
    return { ok: false, error: "Couldn't save the report. Try again in a moment." };
  }

  // Never decremented, so deleting and re-adding a report doesn't re-trigger
  // a tip prompt. A failure here only affects tip prompts.
  const { error: countError } = await admin.rpc("record_report_added", { p_user_id: userId });
  if (countError) {
    console.error(`Report ${data.id}: could not record report creation (${countError.code ?? "unknown"})`);
  }

  return { ok: true, id: data.id };
}

export interface LiveReportSource {
  id: string;
  shareable_link: string;
  red61_username: string;
  red61_password_encrypted: string;
}

export type LiveFetchFailure = "credentials" | "unreachable" | "parse" | "unknown";

export type LiveFetchResult =
  | { ok: true; snapshot: LiveReport }
  | { ok: false; reason: LiveFetchFailure; error: string };

export const LIVE_FETCH_INTERVAL_SECONDS = 20;

export type LiveFetchClaim = { ok: true } | { ok: false; retryAfterSeconds: number } | { ok: false; notFound: true };

/**
 * Claims the report's live-fetch slot: at most one Red61 fetch per report
 * every 20 seconds, shared by the dashboard and the Telegram bot. The claim
 * is one conditional update in the database (claim_live_fetch), so it is exact across Workers. Must be the service-role client.
 */
export async function claimLiveFetch(admin: SupabaseClient, reportId: string): Promise<LiveFetchClaim> {
  const { data, error } = await admin.rpc("claim_live_fetch", {
    p_report_id: reportId,
    p_min_interval_seconds: LIVE_FETCH_INTERVAL_SECONDS,
  });
  if (error) {
    // Fail closed: without the limit we could hammer Red61.
    console.error(`Report ${reportId}: live-fetch claim failed (${error.code ?? "unknown"})`);
    return { ok: false, retryAfterSeconds: LIVE_FETCH_INTERVAL_SECONDS };
  }
  if (data === null || data === undefined) return { ok: false, notFound: true };
  const wait = Number(data);
  if (wait <= 0) return { ok: true };
  return { ok: false, retryAfterSeconds: Math.min(Math.ceil(wait), LIVE_FETCH_INTERVAL_SECONDS) };
}

export const CREDENTIALS_REJECTED_MESSAGE = "Red61 rejected the username or password.";

/**
 * Fetches and parses a report live from Red61. The figures are returned to
 * the caller and never written anywhere: only counts, currency and the
 * error state go back to the database, through `writeClient` (the
 * service-role client; the report trigger rejects these columns from users).
 * `last_checked_at` is set by the claim, not here.
 *
 * On a Red61 401/403 it sets `credentials_invalid_at`, so nothing retries a
 * stale password and locks the user's real Red61 account.
 *
 * Never log the snapshot or any figure from it.
 */
export async function fetchLiveReport(
  supabase: SupabaseClient,
  credentialEncryptionKey: string,
  report: LiveReportSource,
  options: { writeClient: SupabaseClient; now?: () => Date },
): Promise<LiveFetchResult> {
  const writeClient = options.writeClient;
  const now = options.now ?? (() => new Date());

  let parsed: ReturnType<typeof parseRed61Report>;
  try {
    const password = await decryptSecret(report.red61_password_encrypted, credentialEncryptionKey, report.id);
    const html = await fetchRed61Report(report.shareable_link, report.red61_username, password);
    parsed = parseRed61Report(html);
  } catch (error) {
    const failure = classifyLiveError(error);
    console.error(`Report ${report.id}: live fetch failed (${failure.reason}, ${errorClass(error)})`);
    const update: Record<string, unknown> = { last_check_error: failure.error };
    if (failure.reason === "credentials") update.credentials_invalid_at = now().toISOString();
    const { error: writeError } = await writeClient.from("reports").update(update).eq("id", report.id);
    if (writeError) {
      console.error(`Report ${report.id}: could not record the check error (${writeError.code ?? "unknown"})`);
    }
    return { ok: false, ...failure };
  }

  const overrides = await loadCurrencyOverrides(supabase);
  const currency = detectCurrency(report.shareable_link, overrides);

  const { error: writeError } = await writeClient
    .from("reports")
    .update({
      num_events: parsed.eventCount,
      num_venues: parsed.venueCount,
      currency_code: currency.code,
      currency_symbol: currency.symbol,
      last_check_error: null,
    })
    .eq("id", report.id);
  if (writeError) {
    console.error(`Report ${report.id}: could not save report counts (${writeError.code ?? "unknown"})`);
  }

  return {
    ok: true,
    snapshot: {
      fetchedAt: now().toISOString(),
      totalSoldCount: parsed.totalSoldCount,
      totalGrossProfit: parsed.totalGrossProfit,
      eventCount: parsed.eventCount,
      venueCount: parsed.venueCount,
      currency,
      performances: parsed.performances,
    },
  };
}

function errorClass(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}

function classifyLiveError(error: unknown): { reason: LiveFetchFailure; error: string } {
  if (error instanceof Red61FetchError) {
    if (error.status === 401 || error.status === 403) {
      return { reason: "credentials", error: CREDENTIALS_REJECTED_MESSAGE };
    }
    return { reason: "unreachable", error: "Couldn't reach Red61." };
  }
  if (error instanceof Red61ParseError) {
    return { reason: "parse", error: "Red61 sent a page that isn't a Full Sales report." };
  }
  return { reason: "unknown", error: "Something went wrong fetching the report." };
}

/**
 * The "Re-enter Red61 password" flow. Checks the new password
 * against Red61 once (inside the shared 20-second limit, so repeated tries
 * can't lock the Red61 account), then saves it encrypted through the
 * service-role client, which also clears `credentials_invalid_at`.
 * Returns the figures it fetched so the page can show them straight away;
 * they are not stored.
 */
export async function reenterRed61Password(
  userClient: SupabaseClient,
  credentialEncryptionKey: string,
  input: { reportId: string; userId: string; password: string; admin: SupabaseClient; now?: () => Date },
): Promise<{ ok: true; snapshot: LiveReport } | { ok: false; status: number; error: string }> {
  const { data: report } = await userClient
    .from("reports")
    .select("id, shareable_link, red61_username")
    .eq("id", input.reportId)
    .eq("user_id", input.userId)
    .maybeSingle();
  if (!report) return { ok: false, status: 404, error: "Report not found." };

  const claim = await claimLiveFetch(input.admin, report.id);
  if (!claim.ok) {
    if ("notFound" in claim) return { ok: false, status: 404, error: "Report not found." };
    return {
      ok: false,
      status: 429,
      error: `Red61 was contacted moments ago. Wait ${claim.retryAfterSeconds} seconds, then try again.`,
    };
  }

  let validated: ValidatedRed61Report;
  try {
    validated = await validateRed61Report(userClient, {
      shareableLink: report.shareable_link,
      username: report.red61_username,
      password: input.password,
    });
  } catch (error) {
    if (error instanceof ReportValidationError) {
      const rejected = /rejected/i.test(error.message);
      return {
        ok: false,
        status: 400,
        error: rejected ? "Red61 rejected that password. Check it and try again." : error.message,
      };
    }
    throw error;
  }

  const encryptedPassword = await encryptSecret(input.password, credentialEncryptionKey, report.id);
  const { error: saveError } = await input.admin
    .from("reports")
    .update({
      red61_password_encrypted: encryptedPassword,
      credentials_invalid_at: null,
      last_check_error: null,
      num_events: validated.numEvents,
      num_venues: validated.numVenues,
      currency_code: validated.currency.code,
      currency_symbol: validated.currency.symbol,
    })
    .eq("id", report.id)
    .eq("user_id", input.userId);
  if (saveError) {
    console.error(`Report ${report.id}: could not save the new password (${saveError.code ?? "unknown"})`);
    return { ok: false, status: 500, error: "Couldn't save the password. Try again in a moment." };
  }

  return {
    ok: true,
    snapshot: {
      fetchedAt: (input.now ?? (() => new Date()))().toISOString(),
      totalSoldCount: validated.totalSoldCount,
      totalGrossProfit: validated.totalGrossProfit,
      eventCount: validated.numEvents,
      venueCount: validated.numVenues,
      currency: validated.currency,
      performances: validated.performances,
    },
  };
}
