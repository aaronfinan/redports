import { json } from "@sveltejs/kit";
import { checkSameOriginJson, readJsonObject } from "$lib/server/api-guard";
import { requireEnv } from "$lib/server/env";
import { createAdminClient } from "$lib/server/supabase-admin";
import { claimTipPrompt, isTipPromptTrigger, loadTipPromptState } from "$lib/server/tip-prompts";
import { loadTipSummary } from "$lib/server/tips";
import { tipsEnabled } from "$lib/server/tips-enabled";
import type { RequestHandler } from "./$types";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Marks an automatic tip prompt as shown, just before the page displays
 * it. Body `{ prompt: 1 | 2 | 3, trigger }`. Answers `{ show }`: false if
 * the prompt is no longer due (already shown elsewhere, or they tipped).
 */
export const POST: RequestHandler = async ({ request, locals, platform }) => {
  if (!tipsEnabled(platform)) return json({ error: "Not found." }, { status: 404, headers: NO_STORE });
  const guard = checkSameOriginJson(request);
  if (guard) return json({ error: guard.message }, { status: guard.status, headers: NO_STORE });
  if (!locals.user) return json({ error: "Log in first." }, { status: 401, headers: NO_STORE });

  const body = await readJsonObject(request);
  const prompt = body?.prompt;
  const trigger = body?.trigger;
  if ((prompt !== 1 && prompt !== 2 && prompt !== 3) || !isTipPromptTrigger(trigger)) {
    return json({ error: "Unknown prompt." }, { status: 400, headers: NO_STORE });
  }

  const userId = locals.user.id;
  const summary = await loadTipSummary(locals.supabase, userId, { historyLimit: 1 });
  const state = await loadTipPromptState(locals.supabase, userId, summary.hasTipped);
  if (!state) return json({ show: false }, { headers: NO_STORE });

  const env = requireEnv(platform, ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);
  const show = await claimTipPrompt(createAdminClient(env), userId, state, trigger, prompt);
  return json({ show }, { headers: NO_STORE });
};
