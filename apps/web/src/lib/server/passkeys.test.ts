import { describe, expect, it, vi } from "vitest";
import {
  parseCredentialJson,
  parsePasskeyName,
  startPasskeyChallenge,
  verifyPasskey,
  type GoTrueContext,
} from "./passkeys";

const FACTOR_ID = "11111111-2222-4333-8444-555555555555";
const CHALLENGE_ID = "66666666-2222-4333-8444-555555555555";

function context(response: { status?: number; body: unknown }) {
  const fetchMock = vi.fn(
    async (_url: string, _init: RequestInit) =>
      new Response(JSON.stringify(response.body), {
        status: response.status ?? 200,
        headers: { "content-type": "application/json" },
      }),
  );
  const ctx: GoTrueContext = {
    supabaseUrl: "https://project.supabase.co/",
    anonKey: "anon-key",
    accessToken: "user-access-token",
    origin: "https://redports.app",
    fetch: fetchMock as unknown as typeof fetch,
  };
  return { ctx, fetchMock };
}

function sentBody(fetchMock: ReturnType<typeof context>["fetchMock"]) {
  return JSON.parse(String(fetchMock.mock.calls[0][1].body));
}

describe("parsePasskeyName", () => {
  it("trims, collapses spaces and caps the length", () => {
    expect(parsePasskeyName("  Work   laptop ")).toBe("Work laptop");
    expect(parsePasskeyName("x".repeat(60))).toHaveLength(40);
    expect(parsePasskeyName("   ")).toBeNull();
    expect(parsePasskeyName(null)).toBeNull();
  });
});

describe("startPasskeyChallenge", () => {
  it("posts to the factor's challenge endpoint with the user's token", async () => {
    const { ctx, fetchMock } = context({
      body: {
        id: CHALLENGE_ID,
        type: "webauthn",
        expires_at: 1,
        webauthn: {
          type: "request",
          credential_options: { publicKey: { challenge: "abc", rpId: "redports.app", allowCredentials: [] } },
        },
      },
    });
    const result = await startPasskeyChallenge(ctx, FACTOR_ID, "a@example.com");

    expect(fetchMock.mock.calls[0][0]).toBe(`https://project.supabase.co/auth/v1/factors/${FACTOR_ID}/challenge`);
    const headers = fetchMock.mock.calls[0][1].headers as Record<string, string>;
    expect(headers.authorization).toBe("Bearer user-access-token");
    expect(headers.apikey).toBe("anon-key");
    expect(sentBody(fetchMock)).toEqual({
      factorId: FACTOR_ID,
      webauthn: { rpId: "redports.app", rpOrigins: ["https://redports.app"] },
    });
    expect(result).toEqual({
      ok: true,
      factorId: FACTOR_ID,
      challengeId: CHALLENGE_ID,
      ceremony: "request",
      publicKey: { challenge: "abc", rpId: "redports.app", allowCredentials: [] },
    });
  });

  it("fills a blank user name for registration", async () => {
    const { ctx } = context({
      body: {
        id: CHALLENGE_ID,
        type: "webauthn",
        webauthn: {
          type: "create",
          credential_options: { publicKey: { challenge: "abc", user: { id: "dXNlcg", name: "", displayName: "" } } },
        },
      },
    });
    const result = await startPasskeyChallenge(ctx, FACTOR_ID, "a@example.com");
    expect(result.ok && result.publicKey.user).toEqual({ id: "dXNlcg", name: "a@example.com", displayName: "a@example.com" });
  });

  it("passes on Supabase's status and error code", async () => {
    const { ctx } = context({ status: 422, body: { code: "mfa_webauthn_verify_not_enabled", msg: "off" } });
    expect(await startPasskeyChallenge(ctx, FACTOR_ID, "a")).toEqual({
      ok: false,
      status: 422,
      code: "mfa_webauthn_verify_not_enabled",
    });
  });

  it("refuses an answer that isn't a WebAuthn challenge", async () => {
    const { ctx } = context({ body: { id: CHALLENGE_ID, type: "totp" } });
    expect((await startPasskeyChallenge(ctx, FACTOR_ID, "a")).ok).toBe(false);
  });
});

describe("verifyPasskey", () => {
  it("sends the body auth-js sends and returns the new session tokens", async () => {
    const { ctx, fetchMock } = context({ body: { access_token: "aal2-token", refresh_token: "refresh", expires_in: 3600 } });
    const credential = { id: "cred", rawId: "cred", type: "public-key", response: {} };
    const result = await verifyPasskey(ctx, { factorId: FACTOR_ID, challengeId: CHALLENGE_ID, ceremony: "request", credential });

    expect(fetchMock.mock.calls[0][0]).toBe(`https://project.supabase.co/auth/v1/factors/${FACTOR_ID}/verify`);
    expect(sentBody(fetchMock)).toEqual({
      challenge_id: CHALLENGE_ID,
      webauthn: {
        type: "request",
        rpId: "redports.app",
        rpOrigins: ["https://redports.app"],
        credential_response: credential,
      },
    });
    expect(result).toEqual({ ok: true, access_token: "aal2-token", refresh_token: "refresh" });
  });

  it("reports a rejected credential", async () => {
    const { ctx } = context({ status: 500, body: { code: "unexpected_failure" } });
    const result = await verifyPasskey(ctx, {
      factorId: FACTOR_ID,
      challengeId: CHALLENGE_ID,
      ceremony: "request",
      credential: {},
    });
    expect(result).toEqual({ ok: false, status: 500, code: "unexpected_failure" });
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
