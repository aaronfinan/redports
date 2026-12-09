import { describe, expect, it } from 'vitest';
import {
	base64UrlToBytes,
	bytesToBase64Url,
	credentialToJson,
	creationOptionsFromJson,
	requestOptionsFromJson
} from './passkey';

const bytes = (...values: number[]) => new Uint8Array(values);

describe('base64url', () => {
	it('round-trips bytes without padding', () => {
		const value = bytes(0, 255, 62, 63, 250);
		const encoded = bytesToBase64Url(value);
		expect(encoded).not.toMatch(/[+/=]/);
		expect([...base64UrlToBytes(encoded)]).toEqual([...value]);
	});
});

describe('creationOptionsFromJson', () => {
	it('decodes the binary fields and drops nulls', () => {
		const options = creationOptionsFromJson({
			challenge: bytesToBase64Url(bytes(1, 2, 3)),
			rp: { id: 'redports.app', name: 'Redports' },
			user: { id: bytesToBase64Url(bytes(9)), name: 'a@example.com', displayName: 'a@example.com' },
			pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
			excludeCredentials: [{ type: 'public-key', id: bytesToBase64Url(bytes(7, 7)), transports: ['usb'] }],
			hints: null,
			authenticatorSelection: { userVerification: 'preferred', authenticatorAttachment: null }
		});
		expect([...new Uint8Array(options.challenge as ArrayBuffer)]).toEqual([1, 2, 3]);
		expect([...new Uint8Array(options.user.id as ArrayBuffer)]).toEqual([9]);
		expect([...new Uint8Array(options.excludeCredentials![0].id as ArrayBuffer)]).toEqual([7, 7]);
		expect(options.excludeCredentials![0].transports).toEqual(['usb']);
		expect('hints' in options).toBe(false);
		expect(options.authenticatorSelection).toEqual({ userVerification: 'preferred' });
		expect(options.rp).toEqual({ id: 'redports.app', name: 'Redports' });
	});
});

describe('requestOptionsFromJson', () => {
	it('decodes the challenge and allowed credentials', () => {
		const options = requestOptionsFromJson({
			challenge: bytesToBase64Url(bytes(4)),
			rpId: 'redports.app',
			allowCredentials: [{ type: 'public-key', id: bytesToBase64Url(bytes(5)) }]
		});
		expect([...new Uint8Array(options.challenge as ArrayBuffer)]).toEqual([4]);
		expect([...new Uint8Array(options.allowCredentials![0].id as ArrayBuffer)]).toEqual([5]);
		expect(options.rpId).toBe('redports.app');
	});

	it('leaves allowCredentials out when there are none', () => {
		const options = requestOptionsFromJson({ challenge: 'AA', allowCredentials: [] });
		expect(options.allowCredentials).toBeUndefined();
	});
});

describe('credentialToJson', () => {
	it('uses the browser toJSON when there is one', () => {
		const json = { id: 'x', rawId: 'x', type: 'public-key', response: {} };
		expect(credentialToJson({ toJSON: () => json } as unknown as PublicKeyCredential)).toBe(json);
	});

	it('serialises an assertion by hand otherwise', () => {
		const credential = {
			id: 'Y3JlZA',
			rawId: bytes(99, 114, 101, 100).buffer,
			type: 'public-key',
			authenticatorAttachment: 'platform',
			getClientExtensionResults: () => ({}),
			response: {
				clientDataJSON: bytes(1).buffer,
				authenticatorData: bytes(2).buffer,
				signature: bytes(3).buffer,
				userHandle: null
			}
		} as unknown as PublicKeyCredential;
		expect(credentialToJson(credential)).toEqual({
			id: 'Y3JlZA',
			rawId: 'Y3JlZA',
			type: 'public-key',
			clientExtensionResults: {},
			authenticatorAttachment: 'platform',
			response: { clientDataJSON: 'AQ', authenticatorData: 'Ag', signature: 'Aw', userHandle: undefined }
		});
	});

	it('serialises an attestation by hand otherwise', () => {
		const credential = {
			id: 'Y3JlZA',
			rawId: bytes(99, 114, 101, 100).buffer,
			type: 'public-key',
			authenticatorAttachment: null,
			getClientExtensionResults: () => ({}),
			response: {
				clientDataJSON: bytes(1).buffer,
				attestationObject: bytes(4).buffer,
				getTransports: () => ['internal']
			}
		} as unknown as PublicKeyCredential;
		expect(credentialToJson(credential).response).toEqual({
			clientDataJSON: 'AQ',
			attestationObject: 'BA',
			transports: ['internal']
		});
	});

	it('falls back to the fields by hand when toJSON throws (password-manager credentials)', () => {
		const otherRealmBuffer = (bytes: number[]) => {
			const view = new Uint8Array(bytes);
			// Looks like an ArrayBuffer but isn't one from this realm.
			return Object.assign(Object.create(null), { byteLength: view.byteLength, [Symbol.iterator]: view[Symbol.iterator].bind(view) });
		};
		const credential = {
			id: 'Y3JlZA',
			type: 'public-key',
			rawId: new Uint8Array([1, 2, 3]).buffer,
			authenticatorAttachment: null,
			toJSON() {
				throw new TypeError("'toJSON' called on an object that does not implement interface PublicKeyCredential.");
			},
			getClientExtensionResults() {
				throw new TypeError('Illegal invocation');
			},
			response: {
				clientDataJSON: new Uint8Array([123, 125]),
				attestationObject: otherRealmBuffer([4, 5, 6])
			}
		} as unknown as PublicKeyCredential;
		expect(credentialToJson(credential)).toEqual({
			id: 'Y3JlZA',
			rawId: 'AQID',
			type: 'public-key',
			clientExtensionResults: {},
			authenticatorAttachment: undefined,
			response: { clientDataJSON: 'e30', attestationObject: 'BAUG', transports: [] }
		});
	});
});
