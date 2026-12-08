import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchRed61Report, Red61FetchError } from "../src/red61/fetch.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

async function failure(link: string): Promise<Red61FetchError> {
  try {
    await fetchRed61Report(link, "user", "pass");
  } catch (error) {
    expect(error).toBeInstanceOf(Red61FetchError);
    return error as Red61FetchError;
  }
  throw new Error("expected fetchRed61Report to fail");
}

describe("fetchRed61Report errors", () => {
  it("marks a refused link as unsafeUrl, with no status", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const error = await failure("http://example.red61.co.uk/report");
    expect(error.unsafeUrl).toBe(true);
    expect(error.status).toBeUndefined();
    expect(fetchSpy).not.toHaveBeenCalled();

    expect((await failure("https://evil.example.com/report")).unsafeUrl).toBe(true);
  });

  it("does not mark network errors as unsafeUrl", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("network down"))));
    const error = await failure("https://example.red61.co.uk/report");
    expect(error.unsafeUrl).toBe(false);
    expect(error.status).toBeUndefined();
  });
});
