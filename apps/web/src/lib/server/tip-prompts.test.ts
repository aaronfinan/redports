import { describe, expect, it } from "vitest";
import { createSupabaseStub } from "./testing/supabase-stub";
import {
  ALL_PROMPTS_SHOWN,
  claimTipPrompt,
  decideTipPrompt,
  markPromptShown,
  type TipPromptState,
} from "./tip-prompts";

const DAY = 24 * 60 * 60 * 1000;
const now = new Date("2026-12-08T12:00:00Z");
const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();

function state(overrides: Partial<TipPromptState> = {}): TipPromptState {
  return {
    reportsAddedCount: 0,
    firstReportAddedAt: null,
    tipPromptsShown: 0,
    lastTipPromptAt: null,
    hasTipped: false,
    ...overrides,
  };
}

/** Simulates the lifecycle: apply a shown prompt to the state. */
function show(s: TipPromptState, prompt: 1 | 2 | 3, at: Date): TipPromptState {
  return { ...s, tipPromptsShown: markPromptShown(s.tipPromptsShown, prompt), lastTipPromptAt: at.toISOString() };
}

describe("decideTipPrompt", () => {
  it("shows prompt 1 right after the first report", () => {
    expect(decideTipPrompt(state({ reportsAddedCount: 1, firstReportAddedAt: ago(0) }), "report_added", now)).toBe(1);
  });

  it("does not show anything after the second report", () => {
    const s = show(state({ reportsAddedCount: 2, firstReportAddedAt: ago(5 * DAY) }), 1, new Date(now.getTime() - 5 * DAY));
    expect(decideTipPrompt(s, "report_added", now)).toBeNull();
  });

  it("shows prompt 2 after the third report", () => {
    const s = show(state({ reportsAddedCount: 3, firstReportAddedAt: ago(5 * DAY) }), 1, new Date(now.getTime() - 5 * DAY));
    expect(decideTipPrompt(s, "report_added", now)).toBe(2);
  });

  it("catches up with prompt 2 at a later report if the daily limit held it back", () => {
    const shownToday = show(state({ reportsAddedCount: 3, firstReportAddedAt: ago(DAY / 2) }), 1, new Date(now.getTime() - DAY / 2));
    expect(decideTipPrompt(shownToday, "report_added", now)).toBeNull();
    const later = { ...shownToday, reportsAddedCount: 4 };
    expect(decideTipPrompt(later, "report_added", new Date(now.getTime() + DAY))).toBe(2);
  });

  it("never shows prompt 1 to someone past their first report (e.g. existing users)", () => {
    expect(decideTipPrompt(state({ reportsAddedCount: 2, firstReportAddedAt: ago(DAY) }), "report_added", now)).toBeNull();
  });

  it("shows prompt 3 on a dashboard visit 30 days after the first report", () => {
    const s = show(state({ reportsAddedCount: 3, firstReportAddedAt: ago(30 * DAY) }), 2, new Date(now.getTime() - 10 * DAY));
    expect(decideTipPrompt(s, "dashboard", now)).toBe(3);
    expect(decideTipPrompt({ ...s, firstReportAddedAt: ago(29 * DAY) }, "dashboard", now)).toBeNull();
  });

  it("never asks again after prompt 3", () => {
    const s = show(state({ reportsAddedCount: 3, firstReportAddedAt: ago(60 * DAY) }), 3, new Date(now.getTime() - 5 * DAY));
    expect(s.tipPromptsShown).toBe(ALL_PROMPTS_SHOWN);
    expect(decideTipPrompt(s, "dashboard", now)).toBeNull();
    expect(decideTipPrompt({ ...s, reportsAddedCount: 6 }, "report_added", now)).toBeNull();
  });

  it("stops all prompts once someone has tipped", () => {
    expect(
      decideTipPrompt(state({ reportsAddedCount: 1, firstReportAddedAt: ago(0), hasTipped: true }), "report_added", now),
    ).toBeNull();
    expect(
      decideTipPrompt(state({ reportsAddedCount: 3, firstReportAddedAt: ago(40 * DAY), hasTipped: true }), "dashboard", now),
    ).toBeNull();
  });

  it("shows at most one prompt a day", () => {
    const s = state({
      reportsAddedCount: 3,
      firstReportAddedAt: ago(40 * DAY),
      tipPromptsShown: 1,
      lastTipPromptAt: ago(DAY - 1000),
    });
    expect(decideTipPrompt(s, "report_added", now)).toBeNull();
    expect(decideTipPrompt(s, "dashboard", now)).toBeNull();
    expect(decideTipPrompt({ ...s, lastTipPromptAt: ago(DAY) }, "report_added", now)).toBe(2);
  });

  it("deleting and re-adding a report doesn't re-prompt (the count only grows)", () => {
    // reports_added_count counts additions, so re-adding after a delete moves 1 -> 2.
    const afterFirst = show(state({ reportsAddedCount: 1, firstReportAddedAt: ago(3 * DAY) }), 1, new Date(now.getTime() - 3 * DAY));
    expect(decideTipPrompt({ ...afterFirst, reportsAddedCount: 2 }, "report_added", now)).toBeNull();
    // Even with the same count, bit 1 is already set.
    expect(decideTipPrompt(afterFirst, "report_added", now)).toBeNull();
  });

  it("dashboard visits before 30 days show nothing", () => {
    expect(decideTipPrompt(state({ reportsAddedCount: 1, firstReportAddedAt: ago(DAY) }), "dashboard", now)).toBeNull();
    expect(decideTipPrompt(state(), "dashboard", now)).toBeNull();
  });
});

describe("markPromptShown", () => {
  it("sets bits", () => {
    expect(markPromptShown(0, 1)).toBe(1);
    expect(markPromptShown(1, 2)).toBe(3);
    expect(markPromptShown(0, 2)).toBe(3);
    expect(markPromptShown(1, 3)).toBe(7);
  });
});

describe("claimTipPrompt", () => {
  const s = state({ reportsAddedCount: 1, firstReportAddedAt: ago(0) });

  it("marks the prompt shown with a compare-and-set on the old bitmask", async () => {
    const { client, calls } = createSupabaseStub(() => ({ data: { id: "user-1" }, error: null }));
    await expect(claimTipPrompt(client, "user-1", s, "report_added", 1, now)).resolves.toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      table: "profiles",
      op: "update",
      values: { tip_prompts_shown: 1, last_tip_prompt_at: now.toISOString() },
    });
    expect(calls[0].filters).toEqual([
      ["id", "user-1"],
      ["tip_prompts_shown", 0],
    ]);
  });

  it("returns false when another tab already claimed it", async () => {
    const { client } = createSupabaseStub(() => ({ data: null, error: null }));
    await expect(claimTipPrompt(client, "user-1", s, "report_added", 1, now)).resolves.toBe(false);
  });

  it("refuses a prompt that isn't due without writing", async () => {
    const { client, calls } = createSupabaseStub();
    await expect(claimTipPrompt(client, "user-1", s, "report_added", 2, now)).resolves.toBe(false);
    await expect(claimTipPrompt(client, "user-1", s, "dashboard", 3, now)).resolves.toBe(false);
    expect(calls).toHaveLength(0);
  });
});
