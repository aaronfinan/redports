/**
 * Shared (client + server) bits of the automatic tip prompts. The decision
 * itself is server-side: see $lib/server/tip-prompts.ts.
 */

export type TipPrompt = 1 | 2 | 3;

/**
 * `report_added`: the end of report setup (prompts 1 and 2).
 * `dashboard`: any dashboard visit (prompt 3, 30 days after the first report).
 */
export const TIP_PROMPT_TRIGGERS = ["report_added", "dashboard"] as const;
export type TipPromptTrigger = (typeof TIP_PROMPT_TRIGGERS)[number];

/** Query flag a page adds to its redirect when report setup has just finished. */
export const TIP_PROMPT_PARAM = "tip";
export const TIP_PROMPT_REPORT_ADDED = "prompt";

/**
 * Where to send the user once a report's setup is finished, so the
 * dashboard can ask the server whether a tip prompt is due. Use it from
 * any "setup complete" step: `redirect(303, afterReportSetup())`.
 */
export function afterReportSetup(path = "/dashboard"): string {
  const url = new URL(path, "http://local.invalid");
  url.searchParams.set(TIP_PROMPT_PARAM, TIP_PROMPT_REPORT_ADDED);
  return `${url.pathname}${url.search}${url.hash}`;
}

/** Which trigger a dashboard URL represents. */
export function tipPromptTriggerFor(url: URL): TipPromptTrigger {
  return url.searchParams.get(TIP_PROMPT_PARAM) === TIP_PROMPT_REPORT_ADDED ? "report_added" : "dashboard";
}
