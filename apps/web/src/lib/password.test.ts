import { describe, expect, it } from "vitest";
import {
  meetsPasswordRule,
  PASSWORD_MIN_LENGTH,
  PASSWORD_RULE_ERROR,
  PASSWORD_RULE_HINT,
  passwordRuleError,
  weakPasswordMessage,
} from "./password";

describe("password rule", () => {
  it("needs 12 characters with a lowercase letter, a capital letter and a number", () => {
    expect(PASSWORD_MIN_LENGTH).toBe(12);
    expect(meetsPasswordRule("Abcdefghijk1")).toBe(true);
    expect(meetsPasswordRule("correct Horse battery 9")).toBe(true);
  });

  it("refuses passwords missing any part", () => {
    expect(meetsPasswordRule("Abcdefghij1")).toBe(false); // 11 characters
    expect(meetsPasswordRule("abcdefghijk1")).toBe(false); // no capital
    expect(meetsPasswordRule("ABCDEFGHIJK1")).toBe(false); // no lowercase
    expect(meetsPasswordRule("Abcdefghijkl")).toBe(false); // no number
    expect(meetsPasswordRule("ÀBCDÉFGHÏJK1")).toBe(false); // Supabase counts ASCII letters only
  });

  it("explains the rule in the hint and the error", () => {
    expect(passwordRuleError("short")).toBe(PASSWORD_RULE_ERROR);
    expect(passwordRuleError("Abcdefghijk1")).toBeNull();
    for (const text of [PASSWORD_RULE_HINT, PASSWORD_RULE_ERROR]) {
      expect(text).toContain("12 characters");
      expect(text).toContain("lowercase letter");
      expect(text).toContain("capital letter");
      expect(text).toContain("number");
      expect(text).not.toMatch(/\b(we|our|us)\b/i);
    }
  });
});

describe("weakPasswordMessage", () => {
  it("maps Supabase's weak_password refusal", () => {
    expect(weakPasswordMessage({ code: "weak_password", reasons: ["characters"] })).toBe(PASSWORD_RULE_ERROR);
    expect(weakPasswordMessage({ code: "weak_password", reasons: ["pwned"] })).toMatch(/data breach/);
  });

  it("ignores other errors", () => {
    expect(weakPasswordMessage({ code: "email_exists" })).toBeNull();
    expect(weakPasswordMessage(null)).toBeNull();
  });
});
