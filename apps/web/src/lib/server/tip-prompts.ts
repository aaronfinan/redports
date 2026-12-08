/**
 * When the app asks for a tip.
 *
 * | Prompt | When                                         | Shown if                     |
 * |--------|----------------------------------------------|------------------------------|
 * | 1      | right after the first report's setup         | hasn't tipped                |
 * | 2      | right after the third report's setup         | hasn't tipped                |
 * | 3      | first dashboard visit 30+ days after report 1| hasn't tipped, 3 not shown   |
 *
 * After prompt 3 it never asks automatically again; a tip stops it at once;
 * at most one prompt a day. State lives on profiles and is written only by
 * the server (service-role client), when the prompt is actually displayed.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { TIP_PROMPT_TRIGGERS, type TipPrompt, type TipPromptTrigger } from "$lib/tip-prompt";

export const PROMPT_BIT: Record<TipPrompt, number> = { 1: 1, 2: 2, 3: 4 };
export const ALL_PROMPTS_SHOWN = 7;
export const PROMPT_3_AFTER_MS = 30 * 24 * 60 * 60 * 1000;
export const MIN_MS_BETWEEN_PROMPTS = 24 * 60 * 60 * 1000;

export interface TipPromptState {
  reportsAddedCount: number;
  firstReportAddedAt: string | null;
  /** Bitmask: 1 = prompt 1, 2 = prompt 2, 4 = prompt 3. */
  tipPromptsShown: number;
  lastTipPromptAt: string | null;
  hasTipped: boolean;
}

export function isTipPromptTrigger(value: unknown): value is TipPromptTrigger {
  return typeof value === "string" && (TIP_PROMPT_TRIGGERS as readonly string[]).includes(value);
}

/** Which prompt to show now, if any. Pure; see the table above. */
export function decideTipPrompt(
  state: TipPromptState,
  trigger: TipPromptTrigger,
  now: Date = new Date(),
): TipPrompt | null {
  if (state.hasTipped) return null;
  const shown = state.tipPromptsShown;
  if (shown & PROMPT_BIT[3]) return null;

  if (state.lastTipPromptAt) {
    const last = new Date(state.lastTipPromptAt).getTime();
    if (Number.isFinite(last) && now.getTime() - last < MIN_MS_BETWEEN_PROMPTS) return null;
  }

  if (trigger === "report_added") {
    // Prompt 2 catches up at a later report if the daily limit held it back.
    if (state.reportsAddedCount >= 3 && !(shown & PROMPT_BIT[2])) return 2;
    if (state.reportsAddedCount === 1 && !(shown & PROMPT_BIT[1])) return 1;
    return null;
  }

  if (state.firstReportAddedAt) {
    const first = new Date(state.firstReportAddedAt).getTime();
    if (Number.isFinite(first) && now.getTime() - first >= PROMPT_3_AFTER_MS) return 3;
  }
  return null;
}

/** The bitmask after showing `prompt`. Prompt 3 ends automatic asks for good. */
export function markPromptShown(shown: number, prompt: TipPrompt): number {
  if (prompt === 3) return ALL_PROMPTS_SHOWN;
  if (prompt === 2) return shown | PROMPT_BIT[1] | PROMPT_BIT[2];
  return shown | PROMPT_BIT[1];
}

const PROMPT_COLUMNS = "reports_added_count, first_report_added_at, tip_prompts_shown, last_tip_prompt_at";

interface PromptProfileRow {
  reports_added_count: number | null;
  first_report_added_at: string | null;
  tip_prompts_shown: number | null;
  last_tip_prompt_at: string | null;
}

/** Reads prompt state. `hasTipped` comes from loadTipSummary (tips.ts). */
export async function loadTipPromptState(
  supabase: SupabaseClient,
  userId: string,
  hasTipped: boolean,
): Promise<TipPromptState | null> {
  const { data } = await supabase.from("profiles").select(PROMPT_COLUMNS).eq("id", userId).maybeSingle();
  if (!data) return null;
  const row = data as PromptProfileRow;
  return {
    reportsAddedCount: row.reports_added_count ?? 0,
    firstReportAddedAt: row.first_report_added_at,
    tipPromptsShown: row.tip_prompts_shown ?? 0,
    lastTipPromptAt: row.last_tip_prompt_at,
    hasTipped,
  };
}

/**
 * Records that `prompt` is being displayed, if it is still the one due.
 * A conditional update on the old bitmask means two tabs (or a reload)
 * can't both show it. Returns whether the caller should show it.
 */
export async function claimTipPrompt(
  admin: SupabaseClient,
  userId: string,
  state: TipPromptState,
  trigger: TipPromptTrigger,
  prompt: TipPrompt,
  now: Date = new Date(),
): Promise<boolean> {
  if (decideTipPrompt(state, trigger, now) !== prompt) return false;

  const { data, error } = await admin
    .from("profiles")
    .update({
      tip_prompts_shown: markPromptShown(state.tipPromptsShown, prompt),
      last_tip_prompt_at: now.toISOString(),
    })
    .eq("id", userId)
    .eq("tip_prompts_shown", state.tipPromptsShown)
    .select("id")
    .maybeSingle();

  return !error && Boolean(data);
}

export interface DueTipPrompt {
  prompt: TipPrompt;
  trigger: TipPromptTrigger;
}

/**
 * The prompt a page should offer, if any. A page opened with `?tip=prompt`
 * (afterReportSetup) is the end of report setup, so it can show prompts 1
 * and 2; any dashboard page can show prompt 3. Marked shown later by
 * /api/tips/prompt, when the page actually displays it.
 */
export async function loadDueTipPrompt(
  supabase: SupabaseClient,
  userId: string,
  hasTipped: boolean,
  trigger: TipPromptTrigger,
  now: Date = new Date(),
): Promise<DueTipPrompt | null> {
  const state = await loadTipPromptState(supabase, userId, hasTipped);
  if (!state) return null;
  const triggers: TipPromptTrigger[] = trigger === "report_added" ? ["report_added", "dashboard"] : ["dashboard"];
  for (const candidate of triggers) {
    const prompt = decideTipPrompt(state, candidate, now);
    if (prompt) return { prompt, trigger: candidate };
  }
  return null;
}
