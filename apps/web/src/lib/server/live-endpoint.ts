import type { SupabaseClient } from "@supabase/supabase-js";
import type { LiveErrorBody, LiveReport } from "$lib/live-report";
import { checkSameOriginJson, readJsonObject } from "$lib/server/api-guard";
import { claimLiveFetch, fetchLiveReport, type LiveReportSource } from "$lib/server/reports";

/**
 * `POST /api/reports/[id]/live`: fetch a report live from Red61
 * for the signed-in owner and return it. Nothing is cached or stored: the
 * response is `no-store`, the figures go only to the browser (which keeps
 * its own copy on the device), and only counts and error state are written
 * back, through the service-role client.
 */

export const LIVE_RESPONSE_HEADERS: Record<string, string> = {
  "Cache-Control": "no-store, private",
  Vary: "Cookie",
};

const REPORT_COLUMNS =
  "id, shareable_link, red61_username, red61_password_encrypted, is_active, currency_code, currency_symbol, credentials_invalid_at";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface LiveRequestContext {
  request: Request;
  reportId: string;
  userId: string | null;
  /** The signed-in user's client: RLS scopes every read. */
  userClient: SupabaseClient;
  /** Created only once the request has passed every check. */
  getAdmin: () => { admin: SupabaseClient; credentialEncryptionKey: string };
}

interface ReportRow extends LiveReportSource {
  is_active: boolean | null;
  credentials_invalid_at: string | null;
}

function respond(status: number, body: LiveReport | LiveErrorBody, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...LIVE_RESPONSE_HEADERS, ...headers },
  });
}

function credentialsInvalidBody(shared: boolean): LiveErrorBody {
  return {
    credentialsInvalid: true,
    error: shared
      ? "Red61 rejected the password. The owner needs to re-enter it."
      : "Red61 rejected the password. Re-enter it to resume.",
  };
}

export async function handleLiveReportRequest(context: LiveRequestContext): Promise<Response> {
  const guard = checkSameOriginJson(context.request);
  if (guard) return respond(guard.status, { error: guard.message });
  if (!context.userId) return respond(401, { error: "Sign in again to see live figures." });
  if ((await readJsonObject(context.request)) === null) return respond(400, { error: "Send an empty JSON object." });
  if (!UUID_PATTERN.test(context.reportId)) return respond(404, { error: "Report not found." });

  const { data, error } = await context.userClient
    .from("reports")
    .select(REPORT_COLUMNS)
    .eq("id", context.reportId)
    .eq("user_id", context.userId)
    .maybeSingle();
  if (error) {
    console.error(`Report ${context.reportId}: live load failed (${error.code ?? "unknown"})`);
    return respond(502, { error: "Couldn't load this report. Try again in a moment." });
  }
  let report = data as ReportRow | null;
  let shared = false;
  if (!report) {
    // Shared with this user? RLS shows them only their own share rows.
    const { data: share } = await context.userClient
      .from("report_shares")
      .select("report_id")
      .eq("report_id", context.reportId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (!share) return respond(404, { error: "Report not found." });
    // Recipients can't read the row themselves: it holds the credentials.
    const { admin } = context.getAdmin();
    const { data: sharedRow, error: sharedError } = await admin
      .from("reports")
      .select(REPORT_COLUMNS)
      .eq("id", context.reportId)
      .maybeSingle();
    if (sharedError) {
      console.error(`Report ${context.reportId}: shared live load failed (${sharedError.code ?? "unknown"})`);
      return respond(502, { error: "Couldn't load this report. Try again in a moment." });
    }
    report = sharedRow as ReportRow | null;
    shared = true;
  }
  if (!report) return respond(404, { error: "Report not found." });

  if (report.is_active === false) {
    return respond(409, {
      paused: true,
      error: shared ? "Paused by the owner." : "This report is paused.",
    });
  }
  if (report.credentials_invalid_at) return respond(409, credentialsInvalidBody(shared));

  const { admin, credentialEncryptionKey } = context.getAdmin();

  const claim = await claimLiveFetch(admin, report.id);
  if (!claim.ok) {
    if ("notFound" in claim) return respond(404, { error: "Report not found." });
    return respond(
      429,
      { rateLimited: true, retryAfter: claim.retryAfterSeconds, error: "Fetched just now. Try again in a few seconds." },
      { "Retry-After": String(claim.retryAfterSeconds) },
    );
  }

  const result = await fetchLiveReport(context.userClient, credentialEncryptionKey, report, { writeClient: admin });
  if (!result.ok) {
    if (result.reason === "credentials") return respond(409, credentialsInvalidBody(shared));
    return respond(502, {
      error:
        result.reason === "parse"
          ? "Red61 didn't send a Full Sales report. Check the report's link in Red61."
          : "Couldn't reach Red61 just now. Try again in a minute.",
    });
  }

  return respond(200, result.snapshot);
}
