import { describe, expect, it, vi } from "vitest";
import {
  deletePasskey,
  listPasskeys,
  parseCredentialJson,
  startPasskeyRegistration,
  startPasskeySignIn,
  verifyPasskeyRegistration,
  verifyPasskeySignIn,
  type GoTrueContext,
} from "./passkeys";

const CHALLENGE_ID = "66666666-2222-4333-8444-555555555555";
const PASSKEY_ID = "11111111-2222-4333-8444-555555555555";

function context(response: { status?: number; body: unknown }, { signedIn = true } = {}) {
  const fetchMock = vi.fn(
    async (_url: string, _init: RequestInit) =>
      new Response(response.body === undefined ? null : JSON.stringify(response.body), {
        status: response.status ?? 200,
        headers: { "content-type": "application/json" },
      }),
  );
  const ctx: GoTrueContext = {
    supabaseUrl: "https://project.supabase.co/",
    anonKey: "publishable-key",
    accessToken: signedIn ? "user-access-token" : undefined,
    fetch: fetchMock as unknown as typeof fetch,
  };
  return { ctx, fetchMock };
}

function call(fetchMock: ReturnType<typeof context>["fetchMock"]) {
  const [url, init] = fetchMock.mock.calls[0];
  return {
    url,
    method: init.method,
    headers: init.headers as Record<string, string>,
    body: init.body ? JSON.parse(String(init.body)) : undefined,
  };
}

const credential = { id: "Y3JlZA", rawId: "Y3JlZA", type: "public-key", response: {} };

describe("startPasskeyRegistration", () => {
  it("posts to the registration options endpoint with the user's token", async () => {
    const { ctx, fetchMock } = context({
      body: {
        challenge_id: CHALLENGE_ID,
        expires_at: 1,
        options: { challenge: "abc", rp: { id: "redports.app" }, user: { id: "dXNlcg", name: "a@example.com", displayName: "" } },
      },
    });
    const result = await startPasskeyRegistration(ctx, "fallback");

    const sent = call(fetchMock);
    expect(sent.url).toBe("https://project.supabase.co/auth/v1/passkeys/registration/options");
    expect(sent.method).toBe("POST");
    expect(sent.headers.authorization).toBe("Bearer user-access-token");
    expect(sent.headers.apikey).toBe("publishable-key");
    expect(sent.body).toEqual({});
    expect(result).toEqual({
      ok: true,
      challengeId: CHALLENGE_ID,
      publicKey: {
        challenge: "abc",
        rp: { id: "redports.app" },
        user: { id: "dXNlcg", name: "a@example.com", displayName: "a@example.com" },
      },
    });
  });

  it("fills a blank user name", async () => {
    const { ctx } = context({
      body: { challenge_id: CHALLENGE_ID, options: { publicKey: { challenge: "abc", user: { id: "dXNlcg" } } } },
    });
    const result = await startPasskeyRegistration(ctx, "a@example.com");
    expect(result.ok && result.publicKey.user).toEqual({ id: "dXNlcg", name: "a@example.com", displayName: "a@example.com" });
  });

  it("passes on Supabase's status and error code", async () => {
    const { ctx } = context({ status: 403, body: { code: 403, error_code: "insufficient_aal", msg: "AAL2 required" } });
    expect(await startPasskeyRegistration(ctx, "x")).toEqual({ ok: false, status: 403, code: "insufficient_aal" });
  });

  it("refuses an answer without options", async () => {
    const { ctx } = context({ body: { challenge_id: CHALLENGE_ID } });
    expect(await startPasskeyRegistration(ctx, "x")).toEqual({ ok: false, status: 502, code: "unexpected_options" });
  });
});

describe("verifyPasskeyRegistration", () => {
  it("sends the body auth-js sends and returns the saved passkey", async () => {
    const { ctx, fetchMock } = context({
      body: { id: PASSKEY_ID, friendly_name: "iCloud Keychain", created_at: "2026-12-09T00:00:00Z" },
    });
    const result = await verifyPasskeyRegistration(ctx, { challengeId: CHALLENGE_ID, credential });
    const sent = call(fetchMock);
    expect(sent.url).toBe("https://project.supabase.co/auth/v1/passkeys/registration/verify");
    expect(sent.body).toEqual({ challenge_id: CHALLENGE_ID, credential });
    expect(result).toEqual({
      ok: true,
      passkey: { id: PASSKEY_ID, name: "iCloud Keychain", createdAt: "2026-12-09T00:00:00Z", lastUsedAt: null },
    });
  });

  it("reports a rejected credential", async () => {
    const { ctx } = context({ status: 400, body: { error_code: "webauthn_verification_failed" } });
    expect(await verifyPasskeyRegistration(ctx, { challengeId: CHALLENGE_ID, credential })).toEqual({
      ok: false,
      status: 400,
      code: "webauthn_verification_failed",
    });
  });
});

describe("listPasskeys and deletePasskey", () => {
  it("lists newest first, naming unnamed ones", async () => {
    const { ctx, fetchMock } = context({
      body: [
        { id: "a", created_at: "2026-01-01T00:00:00Z" },
        { id: "b", friendly_name: "YubiKey", created_at: "2026-02-01T00:00:00Z", last_used_at: "2026-03-01T00:00:00Z" },
      ],
    });
    const result = await listPasskeys(ctx);
    expect(call(fetchMock).method).toBe("GET");
    expect(call(fetchMock).body).toBeUndefined();
    expect(result).toEqual({
      ok: true,
      passkeys: [
        { id: "b", name: "YubiKey", createdAt: "2026-02-01T00:00:00Z", lastUsedAt: "2026-03-01T00:00:00Z" },
        { id: "a", name: "Passkey", createdAt: "2026-01-01T00:00:00Z", lastUsedAt: null },
      ],
    });
  });

  it("deletes by id, and refuses an id that isn't one", async () => {
    const { ctx, fetchMock } = context({ status: 204, body: undefined });
    expect(await deletePasskey(ctx, PASSKEY_ID)).toEqual({ ok: true });
    expect(call(fetchMock)).toMatchObject({
      url: `https://project.supabase.co/auth/v1/passkeys/${PASSKEY_ID}`,
      method: "DELETE",
    });
    expect(await deletePasskey(ctx, "../factors")).toEqual({ ok: false, status: 400, code: "invalid_id" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("passkey sign-in", () => {
  it("starts without a user token and sends the Turnstile token", async () => {
    const { ctx, fetchMock } = context(
      { body: { challenge_id: CHALLENGE_ID, options: { challenge: "abc", rpId: "redports.app" } } },
      { signedIn: false },
    );
    const result = await startPasskeySignIn(ctx, "turnstile-token");
    const sent = call(fetchMock);
    expect(sent.url).toBe("https://project.supabase.co/auth/v1/passkeys/authentication/options");
    expect(sent.headers.authorization).toBeUndefined();
    expect(sent.body).toEqual({ gotrue_meta_security: { captcha_token: "turnstile-token" } });
    expect(result).toEqual({ ok: true, challengeId: CHALLENGE_ID, publicKey: { challenge: "abc", rpId: "redports.app" } });
  });

  it("passes on a captcha refusal", async () => {
    const { ctx } = context({ status: 400, body: { code: 400, error_code: "captcha_failed" } }, { signedIn: false });
    expect(await startPasskeySignIn(ctx, undefined)).toEqual({ ok: false, status: 400, code: "captcha_failed" });
  });

  it("returns the session tokens, flat or wrapped", async () => {
    for (const body of [
      { access_token: "at", refresh_token: "rt", user: {} },
      { session: { access_token: "at", refresh_token: "rt" }, user: {} },
    ]) {
      const { ctx, fetchMock } = context({ body }, { signedIn: false });
      expect(await verifyPasskeySignIn(ctx, { challengeId: CHALLENGE_ID, credential })).toEqual({
        ok: true,
        access_token: "at",
        refresh_token: "rt",
      });
      expect(call(fetchMock).body).toEqual({ challenge_id: CHALLENGE_ID, credential });
    }
  });

  it("refuses an answer without a session", async () => {
    const { ctx } = context({ body: { user: {} } }, { signedIn: false });
    expect(await verifyPasskeySignIn(ctx, { challengeId: CHALLENGE_ID, credential })).toEqual({
      ok: false,
      status: 502,
      code: "unexpected_verify",
    });
  });
});

describe("parseCredentialJson", () => {
  const assertion = {
    id: "Y3JlZA",
    rawId: "Y3JlZA",
    type: "public-key",
    response: { clientDataJSON: "e30", authenticatorData: "YXV0aA", signature: "c2ln", userHandle: "dXNlcg" },
    clientExtensionResults: {},
  };
  const attestation = {
    id: "Y3JlZA",
    rawId: "Y3JlZA",
    type: "public-key",
    response: { clientDataJSON: "e30", attestationObject: "YXR0" },
  };

  it("accepts PublicKeyCredential JSON for the right ceremony", () => {
    expect(parseCredentialJson(JSON.stringify(assertion), "request")).toEqual(assertion);
    expect(parseCredentialJson(JSON.stringify(attestation), "create")).toEqual(attestation);
  });

  it("refuses the wrong ceremony, bad encodings and junk", () => {
    expect(parseCredentialJson(JSON.stringify(attestation), "request")).toBeNull();
    expect(parseCredentialJson(JSON.stringify(assertion), "create")).toBeNull();
    expect(
      parseCredentialJson(JSON.stringify({ ...assertion, response: { ...assertion.response, signature: "a+b/" } }), "request"),
    ).toBeNull();
    expect(parseCredentialJson(JSON.stringify({ ...assertion, type: "password" }), "request")).toBeNull();
    expect(parseCredentialJson("not json", "request")).toBeNull();
    expect(parseCredentialJson("x".repeat(20_000), "request")).toBeNull();
    expect(parseCredentialJson(null, "request")).toBeNull();
  });
});
