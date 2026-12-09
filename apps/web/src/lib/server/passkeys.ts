/**
 * Passkeys (WebAuthn) as a second factor, with every Supabase call on the
 * server.
 *
 * auth-js's `mfa.webauthn` helpers run the whole ceremony in one place,
 * which needs the browser. Here it is split:
 *
 *   1. server: `mfa.enroll({ factorType: "webauthn" })` (enrolment only),
 *      then POST /auth/v1/factors/{id}/challenge with the user's access
 *      token. Supabase Auth answers with the WebAuthn options as standard
 *      JSON (binary fields base64url), which go to the page as they are.
 *   2. browser: navigator.credentials.create/get, then the credential as
 *      standard JSON (PublicKeyCredential.toJSON()).
 *   3. server: POST /auth/v1/factors/{id}/verify with
 *      `{ challenge_id, webauthn: { type, rpId, rpOrigins, credential_response } }`,
 *      the same body auth-js's mfa.verify sends once it has serialised the
 *      credential. The answer is an AAL2 session, saved with setSession.
 *
 * The relying party (ID, origins, display name) is Supabase Auth's own
 * configuration (webauthn_rp_*); rpId/rpOrigins are sent as auth-js sends
 * them.
 */

export type PasskeyCeremony = "create" | "request";

export interface GoTrueContext {
  /** PUBLIC_SUPABASE_URL */
  supabaseUrl: string;
  /** PUBLIC_SUPABASE_ANON_KEY */
  anonKey: string;
  /** The signed-in user's access token (already checked with getUser). */
  accessToken: string;
  /** The page's origin, e.g. https://redports.app. */
  origin: string;
  fetch?: typeof fetch;
}

export interface PasskeyChallenge {
  factorId: string;
  challengeId: string;
  ceremony: PasskeyCeremony;
  /** PublicKeyCredentialCreationOptionsJSON or PublicKeyCredentialRequestOptionsJSON. */
  publicKey: Record<string, unknown>;
}

export type GoTrueFailure = { ok: false; status: number; code: string | null };

export const PASSKEY_NAME_MAX_LENGTH = 40;
/** A credential JSON is around 1-2 KB; anything far bigger isn't one. */
export const PASSKEY_CREDENTIAL_MAX_LENGTH = 16_384;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]*$/;

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

/** Trimmed, single spaces, at most 40 characters. Null when empty. */
export function parsePasskeyName(value: FormDataEntryValue | null): string | null {
  const name = String(value ?? "")
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!name) return null;
  return name.slice(0, PASSKEY_NAME_MAX_LENGTH);
}

function rpFor(origin: string): { rpId: string; rpOrigins: string[] } {
  const url = new URL(origin);
  return { rpId: url.hostname, rpOrigins: [url.origin] };
}

async function goTruePost(
  context: GoTrueContext,
  path: string,
  body: unknown,
): Promise<{ ok: true; data: unknown } | GoTrueFailure> {
  const doFetch = context.fetch ?? fetch;
  let response: Response;
  try {
    response = await doFetch(`${context.supabaseUrl.replace(/\/+$/, "")}/auth/v1${path}`, {
      method: "POST",
      headers: {
        apikey: context.anonKey,
        authorization: `Bearer ${context.accessToken}`,
        "content-type": "application/json;charset=UTF-8",
        "x-supabase-api-version": "2024-01-01",
      },
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, status: 0, code: null };
  }

  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok) {
    const code =
      data && typeof data === "object" && "code" in data && typeof data.code === "string"
        ? data.code
        : data && typeof data === "object" && "error_code" in data && typeof data.error_code === "string"
          ? data.error_code
          : null;
    return { ok: false, status: response.status, code };
  }
  return { ok: true, data };
}

/**
 * Starts a ceremony for a WebAuthn factor: "create" for an unverified
 * (just enrolled) factor, "request" for a verified one.
 * `fallbackUserName` fills user.name/displayName when Supabase leaves them
 * blank (browsers refuse a blank name), as auth-js does.
 */
export async function startPasskeyChallenge(
  context: GoTrueContext,
  factorId: string,
  fallbackUserName: string,
): Promise<({ ok: true } & PasskeyChallenge) | GoTrueFailure> {
  const result = await goTruePost(context, `/factors/${factorId}/challenge`, {
    factorId,
    webauthn: rpFor(context.origin),
  });
  if (!result.ok) return result;

  const data = result.data as {
    id?: unknown;
    type?: unknown;
    webauthn?: { type?: unknown; credential_options?: { publicKey?: unknown } };
  } | null;
  const ceremony = data?.webauthn?.type;
  const publicKey = data?.webauthn?.credential_options?.publicKey;
  if (
    data?.type !== "webauthn" ||
    typeof data.id !== "string" ||
    (ceremony !== "create" && ceremony !== "request") ||
    !publicKey ||
    typeof publicKey !== "object"
  ) {
    return { ok: false, status: 502, code: "unexpected_challenge" };
  }

  const options = { ...(publicKey as Record<string, unknown>) };
  if (ceremony === "create" && options.user && typeof options.user === "object") {
    const user = { ...(options.user as Record<string, unknown>) };
    if (!user.name) user.name = fallbackUserName;
    if (!user.displayName) user.displayName = user.name;
    options.user = user;
  }

  return { ok: true, factorId, challengeId: data.id, ceremony, publicKey: options };
}

export interface PasskeySessionTokens {
  access_token: string;
  refresh_token: string;
}

/** Checks the credential with Supabase Auth. Success is an AAL2 session. */
export async function verifyPasskey(
  context: GoTrueContext,
  params: {
    factorId: string;
    challengeId: string;
    ceremony: PasskeyCeremony;
    credential: Record<string, unknown>;
  },
): Promise<({ ok: true } & PasskeySessionTokens) | GoTrueFailure> {
  const result = await goTruePost(context, `/factors/${params.factorId}/verify`, {
    challenge_id: params.challengeId,
    webauthn: {
      type: params.ceremony,
      ...rpFor(context.origin),
      credential_response: params.credential,
    },
  });
  if (!result.ok) return result;

  const data = result.data as { access_token?: unknown; refresh_token?: unknown } | null;
  if (typeof data?.access_token !== "string" || typeof data.refresh_token !== "string") {
    return { ok: false, status: 502, code: "unexpected_verify" };
  }
  return { ok: true, access_token: data.access_token, refresh_token: data.refresh_token };
}

function isBase64Url(value: unknown, { optional = false } = {}): boolean {
  if (value === undefined || value === null) return optional;
  return typeof value === "string" && value.length > 0 && BASE64URL_PATTERN.test(value);
}

/**
 * The browser's credential as posted by the page (PublicKeyCredential JSON).
 * Only the shape is checked here; Supabase Auth checks the signature,
 * challenge and origin. Null when it isn't a credential for this ceremony.
 */
export function parseCredentialJson(
  value: FormDataEntryValue | null,
  ceremony: PasskeyCeremony,
): Record<string, unknown> | null {
  const text = typeof value === "string" ? value : "";
  if (!text || text.length > PASSKEY_CREDENTIAL_MAX_LENGTH) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const credential = parsed as Record<string, unknown>;
  const response = credential.response as Record<string, unknown> | undefined;

  if (credential.type !== "public-key" || !isBase64Url(credential.id) || !isBase64Url(credential.rawId)) return null;
  if (!response || typeof response !== "object" || !isBase64Url(response.clientDataJSON)) return null;

  if (ceremony === "create") {
    if (!isBase64Url(response.attestationObject)) return null;
  } else if (
    !isBase64Url(response.authenticatorData) ||
    !isBase64Url(response.signature) ||
    !isBase64Url(response.userHandle, { optional: true })
  ) {
    return null;
  }
  return credential;
}
