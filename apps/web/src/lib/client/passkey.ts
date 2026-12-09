/**
 * The browser half of a passkey ceremony (see $lib/server/passkeys.ts).
 * Options arrive from a server action as standard WebAuthn JSON; the
 * credential goes back the same way. Nothing here talks to Supabase.
 */

type Json = Record<string, unknown>;

export function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
	const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
	const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
	const binary = atob(padded);
	const bytes = new Uint8Array(new ArrayBuffer(binary.length));
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
	return bytes;
}

export function bytesToBase64Url(value: ArrayBuffer | ArrayBufferView): string {
	// ArrayBuffer.isView rather than instanceof: a password manager's
	// extension can hand back buffers from another realm, which fail instanceof.
	const bytes = ArrayBuffer.isView(value)
		? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
		: new Uint8Array(value);
	let binary = '';
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Go's JSON can carry nulls for empty members; WebIDL rejects null for sequences. */
function withoutNulls<T>(value: T): T {
	if (Array.isArray(value)) return value.map(withoutNulls) as T;
	if (value && typeof value === 'object') {
		const result: Json = {};
		for (const [key, item] of Object.entries(value as Json)) {
			if (item !== null && item !== undefined) result[key] = withoutNulls(item);
		}
		return result as T;
	}
	return value;
}

function descriptors(list: unknown): PublicKeyCredentialDescriptor[] | undefined {
	if (!Array.isArray(list) || list.length === 0) return undefined;
	return list.map((item: Json) => ({
		...(item as object),
		type: 'public-key' as const,
		id: base64UrlToBytes(String(item.id))
	})) as PublicKeyCredentialDescriptor[];
}

export function creationOptionsFromJson(json: Json): PublicKeyCredentialCreationOptions {
	const options = withoutNulls(json);
	const user = options.user as Json;
	return {
		...(options as object),
		challenge: base64UrlToBytes(String(options.challenge)),
		user: { ...(user as object), id: base64UrlToBytes(String(user.id)) },
		excludeCredentials: descriptors(options.excludeCredentials)
	} as unknown as PublicKeyCredentialCreationOptions;
}

export function requestOptionsFromJson(json: Json): PublicKeyCredentialRequestOptions {
	const options = withoutNulls(json);
	return {
		...(options as object),
		challenge: base64UrlToBytes(String(options.challenge)),
		allowCredentials: descriptors(options.allowCredentials)
	} as unknown as PublicKeyCredentialRequestOptions;
}

/** Calls an optional method, treating a missing or throwing one as absent. */
function tryCall<T>(fn: (() => T) | undefined): T | undefined {
	try {
		return fn?.();
	} catch {
		return undefined;
	}
}

/**
 * PublicKeyCredential.toJSON() where the browser has it and it works,
 * otherwise the same fields by hand. Password managers that make passkeys
 * themselves (Bitwarden, 1Password) hand back their own credential objects:
 * the browser's toJSON then throws on them, and their optional methods may
 * be missing.
 */
export function credentialToJson(credential: PublicKeyCredential): Json {
	if (typeof (credential as { toJSON?: unknown }).toJSON === 'function') {
		try {
			const json = credential.toJSON() as unknown as Json;
			if (json && typeof json === 'object' && json.response) return json;
		} catch {
			// Fall through to the fields by hand.
		}
	}
	const response = credential.response;
	const base: Json = {
		id: credential.id,
		rawId: bytesToBase64Url(credential.rawId),
		type: 'public-key',
		clientExtensionResults: tryCall(() => credential.getClientExtensionResults()) ?? {},
		authenticatorAttachment: credential.authenticatorAttachment ?? undefined
	};
	if ('attestationObject' in response) {
		const attestation = response as AuthenticatorAttestationResponse;
		return {
			...base,
			response: {
				clientDataJSON: bytesToBase64Url(attestation.clientDataJSON),
				attestationObject: bytesToBase64Url(attestation.attestationObject),
				transports: tryCall(() => attestation.getTransports()) ?? []
			}
		};
	}
	const assertion = response as AuthenticatorAssertionResponse;
	return {
		...base,
		response: {
			clientDataJSON: bytesToBase64Url(assertion.clientDataJSON),
			authenticatorData: bytesToBase64Url(assertion.authenticatorData),
			signature: bytesToBase64Url(assertion.signature),
			userHandle: assertion.userHandle ? bytesToBase64Url(assertion.userHandle) : undefined
		}
	};
}

export function passkeysSupported(): boolean {
	return (
		typeof window !== 'undefined' &&
		typeof window.PublicKeyCredential === 'function' &&
		typeof navigator.credentials?.create === 'function'
	);
}

export type CeremonyResult = { ok: true; credential: string } | { ok: false; cancelled: boolean };

/**
 * Runs navigator.credentials.create or .get and returns the credential as
 * a JSON string for a hidden form field. `cancelled` is true when the person
 * closed the prompt (or it timed out), which needs no error message.
 */
export async function runPasskeyCeremony(ceremony: 'create' | 'request', publicKey: Json): Promise<CeremonyResult> {
	try {
		const credential =
			ceremony === 'create'
				? await navigator.credentials.create({ publicKey: creationOptionsFromJson(publicKey) })
				: await navigator.credentials.get({ publicKey: requestOptionsFromJson(publicKey) });
		if (!credential || credential.type !== 'public-key') return { ok: false, cancelled: false };
		return { ok: true, credential: JSON.stringify(credentialToJson(credential as PublicKeyCredential)) };
	} catch (error) {
		const name = error instanceof DOMException ? error.name : '';
		return { ok: false, cancelled: name === 'NotAllowedError' || name === 'AbortError' };
	}
}
