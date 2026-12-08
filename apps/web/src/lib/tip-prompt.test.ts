import { describe, expect, it } from "vitest";
import { afterReportSetup, tipPromptTriggerFor } from "./tip-prompt";

describe("afterReportSetup", () => {
  it("adds the prompt flag to the dashboard by default", () => {
    expect(afterReportSetup()).toBe("/dashboard?tip=prompt");
  });

  it("keeps an existing query and hash", () => {
    expect(afterReportSetup("/dashboard/reports/1?saved=1#top")).toBe("/dashboard/reports/1?saved=1&tip=prompt#top");
  });

  it("round-trips through tipPromptTriggerFor", () => {
    expect(tipPromptTriggerFor(new URL(afterReportSetup(), "https://redports.app"))).toBe("report_added");
    expect(tipPromptTriggerFor(new URL("https://redports.app/dashboard"))).toBe("dashboard");
    expect(tipPromptTriggerFor(new URL("https://redports.app/dashboard?tip=cancelled"))).toBe("dashboard");
  });
});
