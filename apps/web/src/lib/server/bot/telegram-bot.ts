import {
  fetchBoundedBlob,
  filterTodaysPerformances,
  formatAccountStatus,
  formatDetailedReport,
  formatMainMenu,
  formatReportsList,
  formatSummaryReport,
  HELP_TEXT,
  QUICK_REPLY_PROMPT,
  sha256Hex,
  TelegramClient,
  type PerformanceRow,
  type ReportScope,
  type TelegramInboundUpdate,
  type TelegramInlineKeyboard,
} from "@redports/core";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AppEnv } from "$lib/server/env";
import { stripeTipsConfigured } from "$lib/server/tips-enabled";
import { claimLiveFetch, fetchLiveReport, getReportUsage, type LiveReportSource } from "$lib/server/reports";

export type TelegramBotEnv = Pick<
  AppEnv,
  "TELEGRAM_BOT_TOKEN" | "CRED_ENCRYPTION_KEY" | "PUBLIC_SITE_URL"
> &
  // Optional: the tip jar is only offered when Stripe is set up.
  Partial<Pick<AppEnv, "STRIPE_SECRET_KEY" | "STRIPE_WEBHOOK_SECRET" | "STRIPE_TIP_PRODUCT_ID">>;

interface ReportRow extends LiveReportSource {
  name: string;
  daily_updates: boolean;
  num_events: number;
  num_venues: number;
  currency_code: string;
  currency_symbol: string;
  is_active: boolean | null;
  credentials_invalid_at: string | null;
  /** Shared with this user by someone else: only the owner can activate it or re-enter its password. */
  shared?: boolean;
}

const CALLBACK = {
  menu: "menu",
  reports: "reports",
  today: "today",
  status: "status",
  billing: "billing",
  help: "help",
  summaryPrefix: "rs:",
  detailedPrefix: "rd:",
  todaySummaryPrefix: "ts:",
  todayDetailedPrefix: "td:",
} as const;

const mainMenuKeyboard: TelegramInlineKeyboard = [
  [
    { text: "Today's Sessions", callback_data: CALLBACK.today },
    { text: "View Reports", callback_data: CALLBACK.reports },
  ],
  [
    { text: "Account Status", callback_data: CALLBACK.status },
    { text: "Help", callback_data: CALLBACK.help },
  ],
];

/** 
 * Sets the bot's profile photo. Call this once during setup.
 * @param botToken - Your bot token from BotFather
 * @param photoUrl - URL to the image, or path to local file
 * @returns Promise resolving to success/error result
 */
export async function setBotProfilePhoto(
  botToken: string,
  photoUrl: string,
): Promise<{ success: boolean; error?: string }> {
  try {
    const client = new TelegramClient({ botToken });
    const imageBlob = await fetchBoundedBlob(photoUrl, { maxBytes: 10 * 1024 * 1024 });

    if (imageBlob.size > 10 * 1024 * 1024) {
      return { success: false, error: 'Image must be less than 10MB' };
    }

    const result = await client.setMyProfilePhoto(imageBlob);
    
    if (!result.ok) {
      return { 
        success: false, 
        error: result.error?.description || 'Failed to set profile photo' 
      };
    }
    
    return { success: true };
  } catch (error) {
    // Class only: a fetch error can echo the Bot API URL, which holds the token.
    return {
      success: false,
      error: error instanceof Error ? error.name : 'Unknown error',
    };
  }
}

/** Reply to a chat that isn't linked to any account. */
export function unlinkedChatMessage(siteUrl: string): string {
  return `Sign in at ${siteUrl.replace(/^https?:\/\//, "")} and turn on Telegram for a report to link this chat.`;
}

/** Reply when the account has no report with Telegram turned on. */
export function noTelegramReportsMessage(siteUrl: string): string {
  return `No reports have Telegram turned on yet. Open a report at ${siteUrl}/dashboard, then turn on Telegram under Updates.`;
}

/** Entry point for Telegram message and callback-query webhook updates. */
export async function handleTelegramUpdate(
  supabase: SupabaseClient,
  env: TelegramBotEnv,
  update: TelegramInboundUpdate,
): Promise<void> {
  const client = new TelegramClient({ botToken: env.TELEGRAM_BOT_TOKEN });

  // Telegram keeps a progress indicator visible until every callback is answered.
  if (update.callbackQueryId) {
    await client.answerCallbackQuery(update.callbackQueryId);
  }

  const { data: duplicate } = await supabase
    .from("message_log")
    .select("id")
    .contains("metadata", { telegram_update_id: String(update.updateId) })
    .limit(1)
    .maybeSingle();
  if (duplicate) return;

  const { data: logRow, error: logError } = await supabase
    .from("message_log")
    .insert({
      user_id: null,
      direction: "inbound",
      channel: "telegram",
      // Never the user's text: dedupe uses telegram_update_id.
      summary: "inbound",
      metadata: {
        telegram_update_id: String(update.updateId),
        telegram_message_id: update.messageId,
        telegram_callback_query_id: update.callbackQueryId,
        telegram_user_id: update.userId,
        telegram_chat_id: update.chatId,
      },
    })
    .select("id")
    .single();
  if (logError?.code === "23505") return;
  if (logError) throw new Error(`Could not record Telegram update (${logError.code ?? "unknown"})`);

  const start = parseStartCommand(update.text);
  if (start?.token) {
    const linked = await linkTelegramAccount(supabase, update, start.token);
    if (!linked.ok) {
      await client.sendMessage(update.chatId, linked.error);
      return;
    }
    await supabase.from("message_log").update({ user_id: linked.userId }).eq("id", logRow.id);
    await sendMainMenu(client, supabase, update.chatId, linked.userId);
    return;
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("id, telegram_chat_id, telegram_linked_at")
    .eq("telegram_user_id", update.userId)
    .maybeSingle();

  const linkedProfile =
    profile?.telegram_linked_at &&
    String(profile.telegram_chat_id) === String(update.chatId)
      ? profile
      : null;

  if (!linkedProfile) {
    await client.sendMessage(
      update.chatId,
      unlinkedChatMessage(env.PUBLIC_SITE_URL),
    );
    return;
  }

  const userId = linkedProfile.id as string;
  await supabase.from("message_log").update({ user_id: userId }).eq("id", logRow.id);

  if (start) {
    await sendMainMenu(client, supabase, update.chatId, userId);
    return;
  }

  const text = update.text.trim();
  const lower = text.toLowerCase();

  if (
    text === CALLBACK.menu ||
    lower === "menu" ||
    lower === "main menu" ||
    lower === "hi" ||
    lower === "hello" ||
    lower === "/menu"
  ) {
    await sendMainMenu(client, supabase, update.chatId, userId);
    return;
  }

  if (
    text === CALLBACK.reports ||
    lower === "reports" ||
    lower === "view reports" ||
    lower === "my reports" ||
    lower === "list reports" ||
    lower === "/reports"
  ) {
    await sendReportsList(client, supabase, env, update.chatId, userId, "all");
    return;
  }

  if (
    text === CALLBACK.today ||
    lower === "today" ||
    lower === "today's sessions" ||
    lower === "todays sessions" ||
    lower === "/today"
  ) {
    await sendReportsList(client, supabase, env, update.chatId, userId, "today");
    return;
  }

  if (text === CALLBACK.status || lower === "status" || lower === "/status") {
    await sendAccountStatus(client, supabase, update.chatId, userId, stripeTipsConfigured(env));
    return;
  }

  if (
    stripeTipsConfigured(env) &&
    (text === CALLBACK.billing ||
      lower.includes("tip jar") ||
      lower.includes("manage subscription") ||
      lower.includes("cancel subscription"))
  ) {
    await client.sendMessage(
      update.chatId,
      `Redports is free. Leave a tip, or manage a monthly tip, here:\n${env.PUBLIC_SITE_URL}/dashboard/account#tip-jar`,
      [[{ text: "Main Menu", callback_data: CALLBACK.menu }]],
    );
    return;
  }

  if (text === CALLBACK.help || lower === "help" || lower === "/help") {
    await client.sendMessage(update.chatId, HELP_TEXT, [
      [
        { text: "My Reports", callback_data: CALLBACK.reports },
        { text: "Main Menu", callback_data: CALLBACK.menu },
      ],
    ]);
    return;
  }

  if (text.startsWith(CALLBACK.summaryPrefix)) {
    await sendReport(
      client,
      supabase,
      env,
      update.chatId,
      userId,
      text.slice(CALLBACK.summaryPrefix.length),
      "summary",
      undefined,
      "all",
    );
    return;
  }
  if (text.startsWith(CALLBACK.detailedPrefix)) {
    await sendReport(
      client,
      supabase,
      env,
      update.chatId,
      userId,
      text.slice(CALLBACK.detailedPrefix.length),
      "detailed",
      undefined,
      "all",
    );
    return;
  }
  if (text.startsWith(CALLBACK.todaySummaryPrefix)) {
    await sendReport(
      client,
      supabase,
      env,
      update.chatId,
      userId,
      text.slice(CALLBACK.todaySummaryPrefix.length),
      "summary",
      undefined,
      "today",
    );
    return;
  }
  if (text.startsWith(CALLBACK.todayDetailedPrefix)) {
    await sendReport(
      client,
      supabase,
      env,
      update.chatId,
      userId,
      text.slice(CALLBACK.todayDetailedPrefix.length),
      "detailed",
      undefined,
      "today",
    );
    return;
  }

  if (/^\d+$/.test(text)) {
    const handled = await tryResolveNumberedSelection(
      client,
      supabase,
      env,
      update.chatId,
      userId,
      Number(text),
    );
    if (handled) return;
  }

  await client.sendMessage(update.chatId, 'I didn\'t understand that. Send "help" to see what I can do.', [
    [
      { text: "Help", callback_data: CALLBACK.help },
      { text: "Main Menu", callback_data: CALLBACK.menu },
    ],
  ]);
}

function parseStartCommand(text: string): { token: string | null } | null {
  const match = text.trim().match(/^\/start(?:@[A-Za-z0-9_]+)?(?:\s+([A-Za-z0-9_-]{1,64}))?\s*$/);
  if (!match) return null;
  return { token: match[1] ?? null };
}

async function linkTelegramAccount(
  supabase: SupabaseClient,
  update: TelegramInboundUpdate,
  token: string,
): Promise<{ ok: true; userId: string } | { ok: false; error: string }> {
  if (update.chatType !== "private" || typeof update.chatId !== "number") {
    return { ok: false, error: "Please open this link in a private chat with the Redports bot." };
  }

  const tokenHash = await sha256Hex(token);
  const now = new Date().toISOString();
  const { data: tokenRow, error: lookupError } = await supabase
    .from("telegram_link_tokens")
    .select("user_id, expires_at")
    .eq("token_hash", tokenHash)
    .maybeSingle();

  if (lookupError) {
    return { ok: false, error: "We couldn't verify that link. Please generate a new one and try again." };
  }
  if (!tokenRow) {
    return { ok: false, error: "That link is invalid or has already been used. Generate a new link in Redports." };
  }
  if (new Date(tokenRow.expires_at).getTime() <= Date.now()) {
    await supabase.from("telegram_link_tokens").delete().eq("token_hash", tokenHash);
    return { ok: false, error: "That link expired. Generate a new link in Redports and try again." };
  }

  const { data: collisions, error: collisionError } = await supabase
    .from("profiles")
    .select("id, telegram_user_id, telegram_chat_id")
    .or(`telegram_user_id.eq.${update.userId},telegram_chat_id.eq.${update.chatId}`);
  if (collisionError) {
    return { ok: false, error: "We couldn't check this Telegram account. Please try again." };
  }
  const collision = collisions?.find((row) => row.id !== tokenRow.user_id);
  if (collision) {
    return {
      ok: false,
      error:
        "This Telegram account is already linked to another Redports account. Unlink it there or contact support before trying again.",
    };
  }

  // Deleting with the unexpired predicate atomically claims this single-use token.
  const { data: claimed, error: claimError } = await supabase
    .from("telegram_link_tokens")
    .delete()
    .eq("token_hash", tokenHash)
    .eq("user_id", tokenRow.user_id)
    .gt("expires_at", now)
    .select("user_id")
    .maybeSingle();
  if (claimError || !claimed) {
    return {
      ok: false,
      error: "That link expired or was already used. Generate a new link in Redports and try again.",
    };
  }

  const { error: updateError } = await supabase
    .from("profiles")
    .update({
      telegram_chat_id: update.chatId,
      telegram_user_id: update.userId,
      telegram_username: update.username,
      telegram_linked_at: new Date().toISOString(),
    })
    .eq("id", claimed.user_id);

  if (updateError?.code === "23505") {
    return {
      ok: false,
      error:
        "This Telegram account was linked elsewhere at the same time. Generate a new link or contact support.",
    };
  }
  if (updateError) {
    return {
      ok: false,
      error: "We couldn't finish linking your account. Generate a new link and try again.",
    };
  }

  return { ok: true, userId: claimed.user_id as string };
}

async function sendMainMenu(
  client: TelegramClient,
  supabase: SupabaseClient,
  chatId: number | string,
  userId: string,
): Promise<void> {
  const usage = await getReportUsage(supabase, userId);
  await client.sendMessage(chatId, formatMainMenu(usage), mainMenuKeyboard);
}

async function sendAccountStatus(
  client: TelegramClient,
  supabase: SupabaseClient,
  chatId: number | string,
  userId: string,
  tips: boolean,
): Promise<void> {
  const usage = await getReportUsage(supabase, userId);
  await client.sendMessage(chatId, formatAccountStatus(usage, { tips }), [
    [
      { text: "View Reports", callback_data: CALLBACK.reports },
      ...(tips ? [{ text: "Tip jar", callback_data: CALLBACK.billing }] : []),
    ],
    [{ text: "Main Menu", callback_data: CALLBACK.menu }],
  ]);
}

const BOT_REPORT_COLUMNS =
  "id, name, shareable_link, red61_username, red61_password_encrypted, daily_updates, num_events, num_venues, currency_code, currency_symbol, is_active, credentials_invalid_at";

/**
 * The user's reports that have Telegram turned on, then reports shared with
 * them that they turned Telegram on for (their own setting on the share).
 * Reports with Telegram off never appear in Telegram, on demand included:
 * that's the user's privacy choice. The service-role client.
 */
export async function loadUserReports(
  supabase: SupabaseClient,
  userId: string,
  options: { activeOnly?: boolean } = {},
): Promise<ReportRow[]> {
  const activeOnly = options.activeOnly ?? true;
  let query = supabase
    .from("reports")
    .select(BOT_REPORT_COLUMNS)
    .eq("user_id", userId)
    .eq("telegram_enabled", true)
    .order("created_at", { ascending: true });
  if (activeOnly) {
    query = query.eq("is_active", true);
  }
  const [{ data }, shared] = await Promise.all([query, loadSharedTelegramReports(supabase, userId, activeOnly)]);
  return [...((data ?? []) as ReportRow[]), ...shared];
}

async function loadSharedTelegramReports(
  supabase: SupabaseClient,
  userId: string,
  activeOnly: boolean,
): Promise<ReportRow[]> {
  const { data: shares, error } = await supabase
    .from("report_shares")
    .select("report_id, daily_updates")
    .eq("user_id", userId)
    .eq("telegram_enabled", true)
    .order("created_at", { ascending: true });
  if (error) {
    console.error(`Shared Telegram reports load failed (${error.code ?? "unknown"}).`);
    return [];
  }
  const rows = (shares ?? []) as Array<{ report_id: string; daily_updates: boolean }>;
  const ids = rows.map((share) => share.report_id);
  if (ids.length === 0) return [];
  let query = supabase.from("reports").select(BOT_REPORT_COLUMNS).in("id", ids);
  if (activeOnly) query = query.eq("is_active", true);
  const { data } = await query;
  const byId = new Map(((data ?? []) as ReportRow[]).map((report) => [report.id, report]));
  // In the order they were shared, with the recipient's own daily update.
  return rows.flatMap((share) => {
    const report = byId.get(share.report_id);
    return report ? [{ ...report, daily_updates: share.daily_updates, shared: true }] : [];
  });
}

async function sendReportsList(
  client: TelegramClient,
  supabase: SupabaseClient,
  env: TelegramBotEnv,
  chatId: number | string,
  userId: string,
  scope: ReportScope = "all",
): Promise<void> {
  const reports = await loadUserReports(supabase, userId);
  if (reports.length === 0) {
    const allReports = await loadUserReports(supabase, userId, { activeOnly: false });
    const paused = allReports.filter((report) => report.is_active === false);
    if (paused.length > 0) {
      await client.sendMessage(
        chatId,
        paused.some((report) => !report.shared)
          ? `Your Telegram reports are paused. Activate one at ${env.PUBLIC_SITE_URL}/dashboard to see it here.`
          : "The reports shared with you in Telegram are paused by their owners.",
        [[{ text: "Main Menu", callback_data: CALLBACK.menu }]],
      );
      return;
    }
    await client.sendMessage(chatId, noTelegramReportsMessage(env.PUBLIC_SITE_URL), [
      [{ text: "Main Menu", callback_data: CALLBACK.menu }],
    ]);
    return;
  }
  if (reports.length === 1) {
    await sendReport(client, supabase, env, chatId, userId, reports[0]!.id, "summary", reports, scope);
    return;
  }

  await supabase.from("tg_conversation_state").upsert({
    chat_id: chatId,
    user_id: userId,
    state: "awaiting_report_selection",
    context: { reportIds: reports.map((report) => report.id), scope },
    updated_at: new Date().toISOString(),
  });

  const messages = formatReportsList(
    reports.map((report) => ({
      name: report.name,
      numEvents: report.num_events,
      numVenues: report.num_venues,
      dailyUpdates: report.daily_updates,
    })),
  );
  const summaryPrefix =
    scope === "today" ? CALLBACK.todaySummaryPrefix : CALLBACK.summaryPrefix;
  const keyboard: TelegramInlineKeyboard = reports.map((report, index) => [
    {
      text: `${index + 1}. ${report.name}`.slice(0, 64),
      callback_data: `${summaryPrefix}${report.id}`,
    },
  ]);
  keyboard.push([{ text: "Main Menu", callback_data: CALLBACK.menu }]);
  const prompt =
    scope === "today"
      ? "Choose a report for today's sessions or reply with its number."
      : "Choose a report or reply with its number.";
  await sendWithKeyboard(client, chatId, messages, prompt, keyboard);
}

async function tryResolveNumberedSelection(
  client: TelegramClient,
  supabase: SupabaseClient,
  env: TelegramBotEnv,
  chatId: number | string,
  userId: string,
  index: number,
): Promise<boolean> {
  const { data: stateRow } = await supabase
    .from("tg_conversation_state")
    .select("state, context")
    .eq("chat_id", chatId)
    .maybeSingle();
  if (!stateRow || stateRow.state !== "awaiting_report_selection") return false;

  const reportIds = (stateRow.context as { reportIds?: string[]; scope?: ReportScope })?.reportIds ?? [];
  const scope = (stateRow.context as { reportIds?: string[]; scope?: ReportScope })?.scope ?? "all";
  const reportId = reportIds[index - 1];
  if (!reportId) {
    await client.sendMessage(chatId, `Please reply with a number between 1 and ${reportIds.length}.`);
    return true;
  }

  await supabase.from("tg_conversation_state").delete().eq("chat_id", chatId);
  await sendReport(client, supabase, env, chatId, userId, reportId, "summary", undefined, scope);
  return true;
}

async function sendReport(
  client: TelegramClient,
  supabase: SupabaseClient,
  env: TelegramBotEnv,
  chatId: number | string,
  userId: string,
  reportId: string,
  view: "summary" | "detailed",
  preloaded?: ReportRow[],
  scope: ReportScope = "all",
): Promise<void> {
  const reports = preloaded ?? (await loadUserReports(supabase, userId));
  const report = reports.find((row) => row.id === reportId);
  if (!report) {
    await client.sendMessage(chatId, "That report isn't available in Telegram. It may have been removed, or Telegram turned off for it.", [
      [
        { text: "View Reports", callback_data: CALLBACK.reports },
        { text: "Main Menu", callback_data: CALLBACK.menu },
      ],
    ]);
    return;
  }

  if (report.is_active === false) {
    await client.sendMessage(
      chatId,
      report.shared
        ? `"${report.name}" is paused by its owner. It can be requested again once they activate it.`
        : `"${report.name}" is paused. Activate it from your dashboard to request live figures again.`,
      [[{ text: "Main Menu", callback_data: CALLBACK.menu }]],
    );
    return;
  }

  const viewAnotherCallback = scope === "today" ? CALLBACK.today : CALLBACK.reports;
  const hasOtherReports = reports.length > 1;
  const refreshButton = (nextView: "summary" | "detailed") => ({
    text: "Refresh",
    callback_data: reportCallback(scope, nextView, report.id),
  });
  const retryKeyboard: TelegramInlineKeyboard = [
    [{ text: "Retry", callback_data: reportCallback(scope, view, report.id) }],
    [{ text: "Main Menu", callback_data: CALLBACK.menu }],
  ];

  if (report.credentials_invalid_at) {
    await client.sendMessage(chatId, credentialsInvalidText(env, report), [
      [{ text: "Main Menu", callback_data: CALLBACK.menu }],
    ]);
    return;
  }

  // Shares the dashboard's limit: one Red61 fetch per report every 20 s.
  const claim = await claimLiveFetch(supabase, report.id);
  if (!claim.ok) {
    if ("notFound" in claim) {
      await client.sendMessage(chatId, "That report isn't available in Telegram. It may have been removed, or Telegram turned off for it.", [
        [{ text: "Main Menu", callback_data: CALLBACK.menu }],
      ]);
      return;
    }
    await client.sendMessage(chatId, "Just fetched, try again in a few seconds.", retryKeyboard);
    return;
  }

  // Live only: no cached fallback. Nothing from the result is stored.
  const live = await fetchLiveReport(supabase, env.CRED_ENCRYPTION_KEY, report, { writeClient: supabase });
  if (!live.ok) {
    if (live.reason === "credentials") {
      await client.sendMessage(chatId, credentialsInvalidText(env, report), [
        [{ text: "Main Menu", callback_data: CALLBACK.menu }],
      ]);
      return;
    }
    await client.sendMessage(chatId, "Couldn't reach Red61 just now. Try again in a minute.", retryKeyboard);
    return;
  }
  const allPerformances: PerformanceRow[] = live.snapshot.performances as PerformanceRow[];
  const currency = live.snapshot.currency;

  if (allPerformances.length === 0) {
    await client.sendMessage(chatId, `No sales data found for "${report.name}" yet.`, [
      [
        refreshButton("summary"),
        ...(hasOtherReports ? [{ text: "View Another", callback_data: viewAnotherCallback }] : []),
      ],
      [{ text: "Main Menu", callback_data: CALLBACK.menu }],
    ]);
    return;
  }

  const performances =
    scope === "today" ? filterTodaysPerformances(allPerformances) : allPerformances;

  if (scope === "today" && performances.length === 0) {
    await client.sendMessage(chatId, `No sessions today for "${report.name}".`, [
      [
        { text: "Full Report", callback_data: `${CALLBACK.summaryPrefix}${report.id}` },
        ...(hasOtherReports ? [{ text: "View Another", callback_data: CALLBACK.today }] : []),
      ],
      [refreshButton("summary"), { text: "Main Menu", callback_data: CALLBACK.menu }],
    ]);
    return;
  }

  const totals = performances.reduce(
    (result, performance) => {
      result.totalSoldCount += performance.soldCount;
      result.totalGrossProfit += performance.grossProfit;
      return result;
    },
    { totalSoldCount: 0, totalGrossProfit: 0 },
  );
  const messages =
    view === "summary"
      ? formatSummaryReport(report.name, performances, totals, currency, undefined, scope)
      : formatDetailedReport(report.name, performances, totals, currency, undefined, scope);
  const finalMessages = messages;
  const keyboard: TelegramInlineKeyboard =
    scope === "today"
      ? view === "summary"
        ? [
            [{ text: "Full Report", callback_data: `${CALLBACK.summaryPrefix}${report.id}` }],
            [
              { text: "Detailed Report", callback_data: `${CALLBACK.todayDetailedPrefix}${report.id}` },
              ...(hasOtherReports ? [{ text: "View Another", callback_data: CALLBACK.today }] : []),
            ],
            [refreshButton(view), { text: "Main Menu", callback_data: CALLBACK.menu }],
          ]
        : [
            [{ text: "Full Report", callback_data: `${CALLBACK.summaryPrefix}${report.id}` }],
            [
              { text: "Summary Report", callback_data: `${CALLBACK.todaySummaryPrefix}${report.id}` },
              ...(hasOtherReports ? [{ text: "View Another", callback_data: CALLBACK.today }] : []),
            ],
            [refreshButton(view), { text: "Main Menu", callback_data: CALLBACK.menu }],
          ]
      : view === "summary"
        ? [
            [{ text: "Today's Sessions", callback_data: `${CALLBACK.todaySummaryPrefix}${report.id}` }],
            [
              { text: "Detailed Report", callback_data: `${CALLBACK.detailedPrefix}${report.id}` },
              ...(hasOtherReports ? [{ text: "View Another", callback_data: CALLBACK.reports }] : []),
            ],
            [refreshButton(view), { text: "Main Menu", callback_data: CALLBACK.menu }],
          ]
        : [
            [{ text: "Today's Sessions", callback_data: `${CALLBACK.todaySummaryPrefix}${report.id}` }],
            [
              { text: "Summary Report", callback_data: `${CALLBACK.summaryPrefix}${report.id}` },
              ...(hasOtherReports ? [{ text: "View Another", callback_data: CALLBACK.reports }] : []),
            ],
            [refreshButton(view), { text: "Main Menu", callback_data: CALLBACK.menu }],
          ];

  await sendWithKeyboard(client, chatId, finalMessages, QUICK_REPLY_PROMPT, keyboard);
}

function credentialsInvalidText(env: TelegramBotEnv, report: Pick<ReportRow, "name" | "shared">): string {
  if (report.shared) {
    return `Red61 rejected the password for "${report.name}". Its owner needs to re-enter it.`;
  }
  return `Red61 rejected the password for "${report.name}". Re-enter it on the report's page to resume: ${env.PUBLIC_SITE_URL}/dashboard`;
}

function reportCallback(
  scope: ReportScope,
  view: "summary" | "detailed",
  reportId: string,
): string {
  if (scope === "today") {
    return `${view === "detailed" ? CALLBACK.todayDetailedPrefix : CALLBACK.todaySummaryPrefix}${reportId}`;
  }
  return `${view === "detailed" ? CALLBACK.detailedPrefix : CALLBACK.summaryPrefix}${reportId}`;
}

async function sendWithKeyboard(
  client: TelegramClient,
  chatId: number | string,
  messages: string[],
  fallback: string,
  keyboard: TelegramInlineKeyboard,
): Promise<void> {
  if (messages.length === 0) {
    await client.sendMessage(chatId, fallback, keyboard);
    return;
  }
  if (messages.length > 1) {
    await client.sendMessages(chatId, messages.slice(0, -1));
  }
  await client.sendMessage(chatId, messages.at(-1) ?? fallback, keyboard);
}
