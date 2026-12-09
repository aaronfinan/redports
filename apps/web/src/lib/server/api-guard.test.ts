import { describe, expect, it } from "vitest";
import { MAX_JSON_BODY_BYTES, checkSameOriginJson, readBodyCapped, readJsonObject } from "./api-guard";

function request(headers: Record<string, string>, body = "{}") {
  return new Request("https://redports.app/api/tips/checkout", { method: "POST", headers, body });
}

describe("checkSameOriginJson", () => {
  it("accepts a same-origin JSON request", () => {
    expect(
      checkSameOriginJson(request({ "sec-fetch-site": "same-origin", "content-type": "application/json" })),
    ).toBeNull();
    expect(
      checkSameOriginJson(
        request({ "sec-fetch-site": "same-origin", "content-type": "application/json; charset=utf-8" }),
      ),
    ).toBeNull();
  });

  it("rejects cross-site and same-site requests with 403", () => {
    for (const site of ["cross-site", "same-site", "none"]) {
      expect(
        checkSameOriginJson(request({ "sec-fetch-site": site, "content-type": "application/json" }))?.status,
      ).toBe(403);
    }
  });

  it("falls back to an exact Origin match when Sec-Fetch-Site is missing", () => {
    expect(
      checkSameOriginJson(request({ origin: "https://redports.app", "content-type": "application/json" })),
    ).toBeNull();
    expect(
      checkSameOriginJson(request({ origin: "https://evil.example", "content-type": "application/json" }))?.status,
    ).toBe(403);
    expect(checkSameOriginJson(request({ "content-type": "application/json" }))?.status).toBe(403);
  });

  it("rejects non-JSON bodies with 415 (no form posts)", () => {
    for (const type of ["application/x-www-form-urlencoded", "text/plain", "multipart/form-data", ""]) {
      expect(checkSameOriginJson(request({ "sec-fetch-site": "same-origin", "content-type": type }))?.status).toBe(
        415,
      );
    }
  });

  it("rejects large bodies with 413", () => {
    expect(
      checkSameOriginJson(
        request({
          "sec-fetch-site": "same-origin",
          "content-type": "application/json",
          "content-length": String(MAX_JSON_BODY_BYTES + 1),
        }),
      )?.status,
    ).toBe(413);
  });
});

describe("readJsonObject", () => {
  it("returns objects only", async () => {
    expect(await readJsonObject(request({}, '{"a":1}'))).toEqual({ a: 1 });
    expect(await readJsonObject(request({}, "[1]"))).toBeNull();
    expect(await readJsonObject(request({}, "null"))).toBeNull();
    expect(await readJsonObject(request({}, "not json"))).toBeNull();
  });

  it("caps the size even without Content-Length", async () => {
    expect(await readJsonObject(request({}, JSON.stringify({ a: "x".repeat(MAX_JSON_BODY_BYTES) })))).toBeNull();
  });

  it("measures bytes, not characters", async () => {
    // 2,000 three-byte characters: under the cap in characters, over it in bytes.
    const body = JSON.stringify({ a: "€".repeat(2000) });
    expect(body.length).toBeLessThan(MAX_JSON_BODY_BYTES);
    expect(await readJsonObject(request({}, body))).toBeNull();
  });

  it("stops reading a streamed body once it passes the cap", async () => {
    let pulls = 0;
    const chunk = new Uint8Array(1024).fill(0x20);
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        if (pulls > 1000) controller.close();
        else controller.enqueue(chunk);
      },
    });
    const streamed = new Request("https://redports.app/api/x", {
      method: "POST",
      body: stream,
      // @ts-expect-error Node needs duplex for a streamed body.
      duplex: "half",
    });
    expect(await readBodyCapped(streamed)).toBeNull();
    expect(pulls).toBeLessThan(10);
  });

  it("reads a body at the cap", async () => {
    const body = "x".repeat(MAX_JSON_BODY_BYTES);
    expect(await readBodyCapped(request({}, body))).toBe(body);
  });
});
