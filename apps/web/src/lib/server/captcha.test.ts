import { describe, expect, it } from "vitest";
import { captchaTokenFrom, isCaptchaError } from "./captcha";

describe("captchaTokenFrom", () => {
  it("returns the submitted token", () => {
    const form = new FormData();
    form.set("captchaToken", " XXXX.DUMMY.TOKEN.XXXX ");
    expect(captchaTokenFrom(form)).toBe("XXXX.DUMMY.TOKEN.XXXX");
  });

  it("returns undefined when CAPTCHA is off or the value is unusable", () => {
    expect(captchaTokenFrom(new FormData())).toBeUndefined();
    const empty = new FormData();
    empty.set("captchaToken", "   ");
    expect(captchaTokenFrom(empty)).toBeUndefined();
    const huge = new FormData();
    huge.set("captchaToken", "x".repeat(4096));
    expect(captchaTokenFrom(huge)).toBeUndefined();
  });
});

describe("isCaptchaError", () => {
  it("recognises Supabase's CAPTCHA failures", () => {
    expect(isCaptchaError({ code: "captcha_failed", message: "anything" })).toBe(true);
    expect(isCaptchaError({ message: "captcha protection: request disallowed (no captcha response)" })).toBe(true);
  });

  it("ignores other auth errors", () => {
    expect(isCaptchaError({ code: "invalid_credentials", message: "Invalid login credentials" })).toBe(false);
    expect(isCaptchaError(null)).toBe(false);
  });
});
