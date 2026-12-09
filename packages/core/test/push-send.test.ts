import { describe, expect, it, vi } from "vitest";
import {
  assertPushEndpoint,
  base64UrlEncode,
  classifyPushStatus,
  isAllowedPushHost,
  pushTopic,
  sendPush,
} from "../src/push/index.js";

async function vapid() {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"])) as CryptoKeyPair;
  const publicKey = base64UrlEncode(new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer));
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  return { publicKey, privateKey: jwk.d!, subject: "mailto:support@redports.app" };
}

async function subscription(endpoint = "https://fcm.googleapis.com/fcm/send/abc123") {
  const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  return {
    endpoint,
    p256dh: base64UrlEncode(new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer)),
    auth: base64UrlEncode(crypto.getRandomValues(new Uint8Array(16))),
  };
}

describe("push endpoint allow-list", () => {
  it("accepts the push services and their subdomains", () => {
    for (const host of [
      "web.push.apple.com",
      "api.push.apple.com",
      "fcm.googleapis.com",
      "wns2-par02p.notify.windows.com",
      "updates.push.services.mozilla.com",
    ]) {
      expect(isAllowedPushHost(host)).toBe(true);
    }
  });

  it("rejects lookalikes and other hosts", () => {
    for (const host of ["evilpush.apple.com", "push.apple.com.evil.test", "googleapis.com", "example.com", "notify.windows.co"]) {
      expect(isAllowedPushHost(host)).toBe(false);
    }
  });

  it("requires https with no port or credentials", () => {
    expect(() => assertPushEndpoint("http://fcm.googleapis.com/fcm/send/x")).toThrow();
    expect(() => assertPushEndpoint("https://fcm.googleapis.com:8443/fcm/send/x")).toThrow(/port/);
    expect(() => assertPushEndpoint("https://user:pw@fcm.googleapis.com/fcm/send/x")).toThrow();
    expect(() => assertPushEndpoint("https://169.254.169.254/latest")).toThrow();
    expect(() => assertPushEndpoint(`https://fcm.googleapis.com/${"a".repeat(1100)}`)).toThrow(/too long/);
    expect(assertPushEndpoint("https://web.push.apple.com/abc").hostname).toBe("web.push.apple.com");
  });
});

describe("pushTopic", () => {
  it("is 22 base64url characters and stable per id", async () => {
    const topic = await pushTopic("8d6d9c1e-1a2b-4c3d-8e9f-001122334455");
    expect(topic).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(await pushTopic("8d6d9c1e-1a2b-4c3d-8e9f-001122334455")).toBe(topic);
    expect(await pushTopic("other")).not.toBe(topic);
  });
});

describe("classifyPushStatus", () => {
  it.each([
    [201, "ok"],
    [200, "ok"],
    [404, "gone"],
    [410, "gone"],
    [429, "retryable"],
    [500, "retryable"],
    [503, "retryable"],
    [400, "error"],
    [403, "error"],
    [413, "error"],
  ])("%i → %s", (status, expected) => {
    expect(classifyPushStatus(status).status).toBe(expected);
  });
});

describe("sendPush", () => {
  it("posts an encrypted, VAPID-signed request with TTL, urgency and topic", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 201 }));
    const sub = await subscription();
    const result = await sendPush(sub, '{"a":1}', {
      vapid: await vapid(),
      topic: await pushTopic("report-1"),
      fetch: fetchMock as unknown as typeof fetch,
    });
    expect(result).toEqual({ status: "ok", httpStatus: 201 });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(sub.endpoint);
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("manual");
    const headers = init.headers as Record<string, string>;
    expect(headers["Content-Encoding"]).toBe("aes128gcm");
    expect(headers.TTL).toBe("43200");
    expect(headers.Urgency).toBe("normal");
    expect(headers.Topic).toHaveLength(22);
    expect(headers.Authorization).toMatch(/^vapid t=/);
    // Header + key id (86), the 7-byte payload padded to a 1024-byte record, tag (16).
    expect((init.body as ArrayBuffer).byteLength).toBe(86 + 1024 + 16);
  });

  it("maps gone, retryable and error answers", async () => {
    const sub = await subscription();
    const keys = await vapid();
    for (const [status, expected] of [
      [410, "gone"],
      [404, "gone"],
      [429, "retryable"],
      [502, "retryable"],
      [400, "error"],
      [413, "error"],
    ] as const) {
      const result = await sendPush(sub, "{}", {
        vapid: keys,
        fetch: (async () => new Response("", { status })) as unknown as typeof fetch,
      });
      expect(result.status).toBe(expected);
    }
  });

  it("treats network failures as retryable and redirects as errors", async () => {
    const sub = await subscription();
    const keys = await vapid();
    const failed = await sendPush(sub, "{}", {
      vapid: keys,
      fetch: (async () => {
        throw new TypeError("network");
      }) as unknown as typeof fetch,
    });
    expect(failed.status).toBe("retryable");
    const redirected = await sendPush(sub, "{}", {
      vapid: keys,
      fetch: (async () => new Response(null, { status: 302, headers: { Location: "https://evil.test" } })) as unknown as typeof fetch,
    });
    expect(redirected.status).toBe("error");
  });

  it("never sends to an endpoint off the allow-list (re-checked at send time)", async () => {
    const fetchMock = vi.fn();
    const sub = await subscription("https://attacker.example/collect");
    const result = await sendPush(sub, "{}", { vapid: await vapid(), fetch: fetchMock as unknown as typeof fetch });
    expect(result.status).toBe("gone");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("drops subscriptions with unusable keys", async () => {
    const fetchMock = vi.fn();
    const sub = { ...(await subscription()), p256dh: "AAAA" };
    const result = await sendPush(sub, "{}", { vapid: await vapid(), fetch: fetchMock as unknown as typeof fetch });
    expect(result.status).toBe("gone");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
