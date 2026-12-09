/**
 * Passkeys: sign in with a passkey instead of the password, using Supabase
 * Auth's passkey endpoints (/auth/v1/passkeys/...), with every Supabase
 * call on the server.
 *
 * A passkey replaces the password, not the second step: Supabase Auth
 * gives a passkey sign-in an aal1 session, so an account with an
 * authenticator app still goes on to /two-factor. Supabase Auth also
 * refuses to add or remove a passkey from an aal1 session when the account
 * has two-factor sign-in on.
 *
 * auth-js's registerPasskey/signInWithPasskey run the whole ceremony in the
 * browser. Here it is split:
 *
 *   1. server: POST .../registration/options (with the user's token) or
 *      .../authentication/options (with a Turnstile token). Supabase Auth
 *      answers `{ challenge_id, options, expires_at }`, where `options` is
 *      standard WebAuthn JSON (binary fields base64url). It goes to the
 *      page as it is.
 *   2. browser: navigator.credentials.create/get, then the credential as
 *      standard JSON (PublicKeyCredential.toJSON()).
 *   3. server: POST .../registration/verify or .../authentication/verify
 *      with `{ challenge_id, credential }`, the body auth-js sends. Signing
 *      in answers with a session, saved with setSession.
 *
 * The relying party (ID, origins, display name) is Supabase Auth's own
 * configuration (webauthn_rp_*).
 */

export type PasskeyCeremony = "create" | "request";

export interface GoTrueContext {
  /** PUBLIC_SUPABASE_URL */
  supabaseUrl: string;
  /** PUBLIC_SUPABASE_ANON_KEY (the publishable key) */
  anonKey: string;
  /** The signed-in user's access token (already checked with getUser). Absent when signing in. */
  accessToken?: string;
  fetch?: typeof fetch;
}

export interface PasskeyOptions {
  challengeId: string;
  /** PublicKeyCredentialCreationOptionsJSON or PublicKeyCredentialRequestOptionsJSON. */
  publicKey: Record<string, unknown>;
}

export interface Passkey {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface PasskeySessionTokens {
  access_token: string;
  refresh_token: string;
}

export type GoTrueFailure = { ok: false; status: number; code: string | null };

/** A credential JSON is around 1-2 KB; anything far bigger isn't one. */
export const PASSKEY_CREDENTIAL_MAX_LENGTH = 16_384;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]*$/;

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

async function goTrue(
  context: GoTrueContext,
  method: "GET" | "POST" | "DELETE",
  path: string,
  body?: unknown,
): Promise<{ ok: true; data: unknown } | GoTrueFailure> {
  const doFetch = context.fetch ?? fetch;
  const headers: Record<string, string> = {
    apikey: context.anonKey,
    "x-supabase-api-version": "2024-01-01",
  };
  if (context.accessToken) headers.authorization = `Bearer ${context.accessToken}`;
  if (body !== undefined) headers["content-type"] = "application/json;charset=UTF-8";

  let response: Response;
  try {
    response = await doFetch(`${context.supabaseUrl.replace(/\/+$/, "")}/auth/v1${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    return { ok: false, status: 0, code: null };
  }

  let data: unknown = null;
  try {
    const text = await response.text();
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    const record = data && typeof data === "object" ? (data as Record<string, unknown>) : {};
    const code =
      typeof record.error_code === "string" ? record.error_code : typeof record.code === "string" ? record.code : null;
    return { ok: false, status: response.status, code };
  }
  return { ok: true, data };
}

function optionsFrom(data: unknown): PasskeyOptions | null {
  const record = data as { challenge_id?: unknown; options?: unknown } | null;
  if (!record || typeof record.challenge_id !== "string" || !isUuid(record.challenge_id)) return null;
  if (!record.options || typeof record.options !== "object" || Array.isArray(record.options)) return null;
  // Some servers wrap the options as { publicKey: {...} }; take either shape.
  const options = record.options as Record<string, unknown>;
  const publicKey =
    options.publicKey && typeof options.publicKey === "object"
      ? (options.publicKey as Record<string, unknown>)
      : options;
  if (typeof publicKey.challenge !== "string") return null;
  return { challengeId: record.challenge_id, publicKey: { ...publicKey } };
}

/**
 * Add a passkey, step 1: the options for navigator.credentials.create.
 * `fallbackUserName` fills user.name/displayName when Supabase leaves them
 * blank (browsers refuse a blank name).
 */
export async function startPasskeyRegistration(
  context: GoTrueContext,
  fallbackUserName: string,
): Promise<({ ok: true } & PasskeyOptions) | GoTrueFailure> {
  const result = await goTrue(context, "POST", "/passkeys/registration/options", {});
  if (!result.ok) return result;
  const options = optionsFrom(result.data);
  if (!options || !options.publicKey.user || typeof options.publicKey.user !== "object") {
    return { ok: false, status: 502, code: "unexpected_options" };
  }
  const user = { ...(options.publicKey.user as Record<string, unknown>) };
  if (!user.name) user.name = fallbackUserName;
  if (!user.displayName) user.displayName = user.name;
  return { ok: true, challengeId: options.challengeId, publicKey: { ...options.publicKey, user } };
}

function passkeyFrom(item: unknown): Passkey | null {
  const record = item as Record<string, unknown> | null;
  if (!record || typeof record.id !== "string" || typeof record.created_at !== "string") return null;
  return {
    id: record.id,
    name: typeof record.friendly_name === "string" && record.friendly_name.trim() ? record.friendly_name.trim() : "Passkey",
    createdAt: record.created_at,
    lastUsedAt: typeof record.last_used_at === "string" ? record.last_used_at : null,
  };
}

/** Add a passkey, step 2: Supabase Auth checks the new credential and saves it. */
export async function verifyPasskeyRegistration(
  context: GoTrueContext,
  params: { challengeId: string; credential: Record<string, unknown> },
): Promise<({ ok: true } & { passkey: Passkey }) | GoTrueFailure> {
  const result = await goTrue(context, "POST", "/passkeys/registration/verify", {
    challenge_id: params.challengeId,
    credential: params.credential,
  });
  if (!result.ok) return result;
  const passkey = passkeyFrom(result.data);
  if (!passkey) return { ok: false, status: 502, code: "unexpected_verify" };
  return { ok: true, passkey };
}

/** The signed-in user's passkeys, newest first. */
export async function listPasskeys(context: GoTrueContext): Promise<({ ok: true } & { passkeys: Passkey[] }) | GoTrueFailure> {
  const result = await goTrue(context, "GET", "/passkeys");
  if (!result.ok) return result;
  if (!Array.isArray(result.data)) return { ok: false, status: 502, code: "unexpected_list" };
  const passkeys = result.data.map(passkeyFrom).filter((item): item is Passkey => item !== null);
  passkeys.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { ok: true, passkeys };
}

export async function deletePasskey(context: GoTrueContext, passkeyId: string): Promise<{ ok: true } | GoTrueFailure> {
  if (!isUuid(passkeyId)) return { ok: false, status: 400, code: "invalid_id" };
  const result = await goTrue(context, "DELETE", `/passkeys/${passkeyId}`);
  return result.ok ? { ok: true } : result;
}

/** Sign in with a passkey, step 1: the options for navigator.credentials.get. Needs the Turnstile token. */
export async function startPasskeySignIn(
  context: GoTrueContext,
  captchaToken: string | undefined,
): Promise<({ ok: true } & PasskeyOptions) | GoTrueFailure> {
  const result = await goTrue(context, "POST", "/passkeys/authentication/options", {
    gotrue_meta_security: { captcha_token: captchaToken },
  });
  if (!result.ok) return result;
  const options = optionsFrom(result.data);
  if (!options) return { ok: false, status: 502, code: "unexpected_options" };
  return { ok: true, ...options };
}

/** Sign in with a passkey, step 2: Supabase Auth checks the signed challenge. Success is an aal1 session. */
export async function verifyPasskeySignIn(
  context: GoTrueContext,
  params: { challengeId: string; credential: Record<string, unknown> },
): Promise<({ ok: true } & PasskeySessionTokens) | GoTrueFailure> {
  const result = await goTrue(context, "POST", "/passkeys/authentication/verify", {
    challenge_id: params.challengeId,
    credential: params.credential,
  });
  if (!result.ok) return result;
  const data = result.data as { access_token?: unknown; refresh_token?: unknown; session?: unknown } | null;
  // The token response, or (in some versions) the same wrapped in `session`.
  const tokens = (data?.session && typeof data.session === "object" ? data.session : data) as {
    access_token?: unknown;
    refresh_token?: unknown;
  } | null;
  if (typeof tokens?.access_token !== "string" || typeof tokens.refresh_token !== "string") {
    return { ok: false, status: 502, code: "unexpected_verify" };
  }
  return { ok: true, access_token: tokens.access_token, refresh_token: tokens.refresh_token };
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
