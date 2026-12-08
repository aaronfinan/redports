import { describe, expect, it } from "vitest";
import {
  DEFAULT_REPORT_LIMIT,
  isAtReportLimit,
  moreReportsMailto,
  parseReportLimitInput,
  reportLimitMessage,
  resolveReportLimit,
} from "../src/fair-use.js";

describe("fair-use report cap", () => {
  it("defaults to 10 reports", () => {
    expect(DEFAULT_REPORT_LIMIT).toBe(10);
    expect(resolveReportLimit(null)).toBe(10);
    expect(resolveReportLimit(undefined)).toBe(10);
    expect(resolveReportLimit(0)).toBe(10);
    expect(resolveReportLimit(2.5)).toBe(10);
  });

  it("uses an admin override when set", () => {
    expect(resolveReportLimit(25)).toBe(25);
    expect(resolveReportLimit(3)).toBe(3);
  });

  it("is at the limit once the count reaches it", () => {
    expect(isAtReportLimit(9, 10)).toBe(false);
    expect(isAtReportLimit(10, 10)).toBe(true);
    expect(isAtReportLimit(11, 10)).toBe(true);
  });

  it("words the limit message plainly with a support link", () => {
    expect(reportLimitMessage(10)).toBe("Limit of 10 reports reached. Need more? Get in touch.");
    expect(moreReportsMailto()).toMatch(/^mailto:support@redports\.app\?subject=/);
  });

  it("validates the admin report limit field", () => {
    expect(parseReportLimitInput("25")).toEqual({ ok: true, maxReports: 25 });
    expect(parseReportLimitInput(" 12 ")).toEqual({ ok: true, maxReports: 12 });
    expect(parseReportLimitInput(50)).toEqual({ ok: true, maxReports: 50 });
    for (const bad of ["0", "1001", "-3", "2.5", "", "ten", null]) {
      expect(parseReportLimitInput(bad).ok).toBe(false);
    }
  });
});
