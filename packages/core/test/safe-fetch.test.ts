import { describe, expect, it } from "vitest";
import {
  assertSafeHttpsUrl,
  isRed61Hostname,
  UnsafeUrlError,
} from "../src/safe-fetch.js";

describe("assertSafeHttpsUrl", () => {
  it("accepts HTTPS Red61 hostnames", () => {
    const url = assertSafeHttpsUrl("https://reports.red61.com/share/abc", {
      allowedHost: isRed61Hostname,
    });
    expect(url.hostname).toBe("reports.red61.com");
  });

  it("rejects non-HTTPS URLs", () => {
    expect(() => assertSafeHttpsUrl("http://reports.red61.com/share")).toThrow(UnsafeUrlError);
  });

  it("rejects protocol-relative-looking paths when parsed as full URLs", () => {
    expect(() => assertSafeHttpsUrl("https://127.0.0.1/report")).toThrow(UnsafeUrlError);
  });

  it("rejects hostnames outside the Red61 allowlist", () => {
    expect(() =>
      assertSafeHttpsUrl("https://evil.example/report", { allowedHost: isRed61Hostname }),
    ).toThrow(UnsafeUrlError);
  });
});

describe("isRed61Hostname", () => {
  it("matches known Red61 domains", () => {
    expect(isRed61Hostname("af.reports.red61.com.au")).toBe(true);
    expect(isRed61Hostname("reports.red61.co.uk")).toBe(true);
    expect(isRed61Hostname("not-red61.com")).toBe(false);
  });
});
