import { afterEach, describe, expect, it, vi } from "vitest";
import {
  assertSafeHttpsUrl,
  fetchBoundedText,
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

describe("assertSafeHttpsUrl blocked ranges", () => {
  it.each([
    "10.0.0.1",
    "127.0.0.1",
    "169.254.169.254",
    "172.16.0.1",
    "192.168.1.1",
    "100.64.0.1",
    "100.127.255.254",
    "198.18.0.1",
    "198.19.255.254",
    "224.0.0.1",
    "239.255.255.250",
    "240.0.0.1",
    "255.255.255.255",
    "[::1]",
    "[fd00::1]",
    "[fe80::1]",
    "[::ffff:127.0.0.1]",
  ])("blocks %s", (host) => {
    expect(() => assertSafeHttpsUrl(`https://${host}/x`)).toThrow(UnsafeUrlError);
  });

  it.each(["100.63.255.255", "100.128.0.1", "198.17.0.1", "198.20.0.1", "223.255.255.255", "8.8.8.8"])(
    "allows public %s",
    (host) => {
      expect(assertSafeHttpsUrl(`https://${host}/x`).hostname).toBe(host);
    },
  );

  it("blocks integer and hex IPv4 forms after URL normalisation", () => {
    expect(() => assertSafeHttpsUrl("https://2130706433/x")).toThrow(UnsafeUrlError);
    expect(() => assertSafeHttpsUrl("https://0x64.0x40.0.1/x")).toThrow(UnsafeUrlError);
  });
});

describe("fetchBoundedText timeout", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps the timeout armed while the body is read", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const signal = init.signal!;
        // Headers arrive at once; the body never finishes until aborted.
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("partial"));
            signal.addEventListener("abort", () => controller.error(signal.reason ?? new Error("aborted")));
          },
        });
        return new Response(body, { status: 200 });
      }),
    );
    await expect(
      fetchBoundedText("https://reports.red61.com/slow", { allowedHost: isRed61Hostname, timeoutMs: 50 }),
    ).rejects.toBeTruthy();
  });
});
