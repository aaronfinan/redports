import { beforeAll, describe, expect, it, vi } from 'vitest';
import { base64UrlEncode, vapidKeyId } from '@redports/core';
import { createSupabaseStub, type StubCall, type StubResult } from './testing/supabase-stub';
import {
	deviceLabelFromUserAgent,
	enqueueReportAdded,
	handlePushSubscribe,
	handlePushTest,
	handlePushUnsubscribe,
	MAX_PUSH_DEVICES,
	sessionIdFromAccessToken,
	validateSubscription
} from './push';

const SESSION_ID = '5d7c0e9a-1b2c-4d3e-8f90-112233445566';
const USER_ID = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
const DEVICE_ID = '0b6f1d8e-3c2a-4b7e-9f10-1234567890ab';
const IPHONE_UA =
	'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.4 Mobile/15E148 Safari/604.1';

let vapidPublicKey: string;
let p256dh: string;
const auth = base64UrlEncode(new Uint8Array(16).fill(7));

function token(claims: Record<string, unknown>): string {
	const enc = (value: unknown) => base64UrlEncode(new TextEncoder().encode(JSON.stringify(value)));
	return `${enc({ alg: 'HS256' })}.${enc(claims)}.sig`;
}

beforeAll(async () => {
	const vapid = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign'])) as CryptoKeyPair;
	vapidPublicKey = base64UrlEncode(new Uint8Array((await crypto.subtle.exportKey('raw', vapid.publicKey)) as ArrayBuffer));
	const device = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
	p256dh = base64UrlEncode(new Uint8Array((await crypto.subtle.exportKey('raw', device.publicKey)) as ArrayBuffer));
});

function request(path: string, body: unknown, headers: Record<string, string> = {}) {
	return new Request(`https://redports.app${path}`, {
		method: 'POST',
		headers: { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', 'user-agent': IPHONE_UA, ...headers },
		body: typeof body === 'string' ? body : JSON.stringify(body)
	});
}

function adminStub(resolve: (call: StubCall) => StubResult | undefined = () => undefined) {
	const stub = createSupabaseStub(resolve);
	return { ...stub, getAdmin: vi.fn(() => stub.client) };
}

const subscription = () => ({ endpoint: 'https://web.push.apple.com/QGuQyavXutnMfeNr', keys: { p256dh, auth } });

describe('helpers', () => {
	it('reads session_id from the access token claims', () => {
		expect(sessionIdFromAccessToken(token({ sub: USER_ID, session_id: SESSION_ID }))).toBe(SESSION_ID);
		expect(sessionIdFromAccessToken(token({ sub: USER_ID }))).toBeNull();
		expect(sessionIdFromAccessToken('garbage')).toBeNull();
		expect(sessionIdFromAccessToken(null)).toBeNull();
	});

	it('labels devices without keeping the user agent', () => {
		expect(deviceLabelFromUserAgent(IPHONE_UA)).toBe('iPhone · Safari');
		expect(
			deviceLabelFromUserAgent(
				'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36'
			)
		).toBe('Android · Chrome');
		expect(
			deviceLabelFromUserAgent(
				'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0'
			)
		).toBe('Windows · Edge');
		expect(deviceLabelFromUserAgent(null)).toBe('Browser');
	});
});

describe('validateSubscription (allow-list and keys)', () => {
	it('accepts the push services', async () => {
		for (const endpoint of [
			'https://web.push.apple.com/abc',
			'https://fcm.googleapis.com/fcm/send/abc',
			'https://wns2-par02p.notify.windows.com/w/?token=abc',
			'https://updates.push.services.mozilla.com/wpush/v2/abc'
		]) {
			expect((await validateSubscription({ endpoint, keys: { p256dh, auth } })).ok).toBe(true);
		}
	});

	it('rejects other hosts, http, ports and credentials', async () => {
		for (const endpoint of [
			'https://attacker.example/push',
			'https://push.apple.com.attacker.example/x',
			'http://fcm.googleapis.com/fcm/send/abc',
			'https://fcm.googleapis.com:444/fcm/send/abc',
			'https://u:p@fcm.googleapis.com/fcm/send/abc',
			'https://127.0.0.1/x'
		]) {
			expect(await validateSubscription({ endpoint, keys: { p256dh, auth } })).toEqual({
				ok: false,
				error: "This browser's push service isn't supported."
			});
		}
	});

	it('rejects bad keys', async () => {
		const endpoint = 'https://fcm.googleapis.com/fcm/send/abc';
		expect((await validateSubscription({ endpoint, keys: { p256dh: 'AAAA', auth } })).ok).toBe(false);
		expect((await validateSubscription({ endpoint, keys: { p256dh, auth: 'AAAA' } })).ok).toBe(false);
		// 65 bytes starting 0x04 but not a point on the curve.
		const offCurve = base64UrlEncode(new Uint8Array(65).fill(1).map((v, i) => (i === 0 ? 4 : v)));
		expect((await validateSubscription({ endpoint, keys: { p256dh: offCurve, auth } })).ok).toBe(false);
		expect((await validateSubscription({ endpoint })).ok).toBe(false);
	});
});

describe('POST /api/push/subscribe', () => {
	const base = () => ({
		userId: USER_ID,
		accessToken: token({ sub: USER_ID, session_id: SESSION_ID }),
		vapidPublicKey
	});

	it('rejects cross-site and non-JSON requests before anything else', async () => {
		const admin = adminStub();
		const crossSite = await handlePushSubscribe({
			...base(),
			request: request('/api/push/subscribe', subscription(), { 'sec-fetch-site': 'cross-site' }),
			getAdmin: admin.getAdmin
		});
		expect(crossSite.status).toBe(403);
		const form = await handlePushSubscribe({
			...base(),
			request: request('/api/push/subscribe', 'endpoint=x', { 'content-type': 'application/x-www-form-urlencoded' }),
			getAdmin: admin.getAdmin
		});
		expect(form.status).toBe(415);
		expect(admin.getAdmin).not.toHaveBeenCalled();
	});

	it('requires a signed-in user with a session id', async () => {
		const admin = adminStub();
		const anon = await handlePushSubscribe({
			...base(),
			userId: null,
			request: request('/api/push/subscribe', subscription()),
			getAdmin: admin.getAdmin
		});
		expect(anon.status).toBe(401);
		const noSession = await handlePushSubscribe({
			...base(),
			accessToken: token({ sub: USER_ID }),
			request: request('/api/push/subscribe', subscription()),
			getAdmin: admin.getAdmin
		});
		expect(noSession.status).toBe(401);
		expect(admin.getAdmin).not.toHaveBeenCalled();
	});

	it('refuses an endpoint off the allow-list', async () => {
		const admin = adminStub();
		const response = await handlePushSubscribe({
			...base(),
			request: request('/api/push/subscribe', { ...subscription(), endpoint: 'https://attacker.example/x' }),
			getAdmin: admin.getAdmin
		});
		expect(response.status).toBe(400);
		expect(admin.getAdmin).not.toHaveBeenCalled();
	});

	it('saves through the atomic RPC with the session, key id, label and device cap', async () => {
		const admin = adminStub((call) => (call.op === 'rpc' ? { data: DEVICE_ID, error: null } : undefined));
		const response = await handlePushSubscribe({
			...base(),
			request: request('/api/push/subscribe', subscription()),
			getAdmin: admin.getAdmin
		});
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ id: DEVICE_ID });
		expect(response.headers.get('cache-control')).toContain('no-store');
		expect(admin.calls).toHaveLength(1);
		expect(admin.calls[0]).toMatchObject({
			table: 'save_push_subscription',
			op: 'rpc',
			values: {
				p_user_id: USER_ID,
				p_endpoint: 'https://web.push.apple.com/QGuQyavXutnMfeNr',
				p_p256dh: p256dh,
				p_auth: auth,
				p_session_id: SESSION_ID,
				p_vapid_key_id: await vapidKeyId(vapidPublicKey),
				p_device_label: 'iPhone · Safari',
				p_max_devices: MAX_PUSH_DEVICES
			}
		});
	});

	it('reports a save failure plainly', async () => {
		const admin = adminStub(() => ({ data: null, error: { message: 'boom', code: '500' } }));
		const response = await handlePushSubscribe({
			...base(),
			request: request('/api/push/subscribe', subscription()),
			getAdmin: admin.getAdmin
		});
		expect(response.status).toBe(502);
	});
});

describe('POST /api/push/unsubscribe', () => {
	it("deletes only the signed-in user's row for that endpoint", async () => {
		const admin = adminStub();
		const response = await handlePushUnsubscribe({
			request: request('/api/push/unsubscribe', { endpoint: 'https://fcm.googleapis.com/fcm/send/abc' }),
			userId: USER_ID,
			accessToken: null,
			getAdmin: admin.getAdmin
		});
		expect(response.status).toBe(200);
		expect(admin.calls[0]).toMatchObject({
			table: 'push_subscriptions',
			op: 'delete',
			filters: [
				['endpoint', 'https://fcm.googleapis.com/fcm/send/abc'],
				['user_id', USER_ID]
			]
		});
	});

	it('requires sign-in', async () => {
		const admin = adminStub();
		const response = await handlePushUnsubscribe({
			request: request('/api/push/unsubscribe', { endpoint: 'x' }),
			userId: null,
			accessToken: null,
			getAdmin: admin.getAdmin
		});
		expect(response.status).toBe(401);
	});
});

describe('POST /api/push/test', () => {
	function adminFor(devices: unknown[], wait: number) {
		return adminStub((call) => {
			if (call.table === 'push_subscriptions') return { data: devices, error: null };
			if (call.table === 'claim_push_test') return { data: wait, error: null };
			return undefined;
		});
	}

	it('queues a test push for this device', async () => {
		const admin = adminFor([{ id: DEVICE_ID }], 0);
		const queue = { send: vi.fn(async () => undefined) };
		const response = await handlePushTest({
			request: request('/api/push/test', { subscriptionId: DEVICE_ID }),
			userId: USER_ID,
			accessToken: null,
			getAdmin: admin.getAdmin,
			queue
		});
		expect(response.status).toBe(202);
		expect(queue.send).toHaveBeenCalledWith({ kind: 'test', userId: USER_ID, subscriptionId: DEVICE_ID });
		expect(admin.calls.find((call) => call.table === 'claim_push_test')?.values).toEqual({ p_user_id: USER_ID });
	});

	it('is limited to one a minute', async () => {
		const admin = adminFor([{ id: DEVICE_ID }], 42);
		const queue = { send: vi.fn() };
		const response = await handlePushTest({
			request: request('/api/push/test', {}),
			userId: USER_ID,
			accessToken: null,
			getAdmin: admin.getAdmin,
			queue
		});
		expect(response.status).toBe(429);
		expect(response.headers.get('retry-after')).toBe('42');
		expect(queue.send).not.toHaveBeenCalled();
	});

	it('needs a device first, and rejects odd ids', async () => {
		const queue = { send: vi.fn() };
		const none = await handlePushTest({
			request: request('/api/push/test', {}),
			userId: USER_ID,
			accessToken: null,
			getAdmin: adminFor([], 0).getAdmin,
			queue
		});
		expect(none.status).toBe(409);
		const odd = await handlePushTest({
			request: request('/api/push/test', { subscriptionId: '../x' }),
			userId: USER_ID,
			accessToken: null,
			getAdmin: adminFor([], 0).getAdmin,
			queue
		});
		expect(odd.status).toBe(400);
		expect(queue.send).not.toHaveBeenCalled();
	});
});

describe('enqueueReportAdded', () => {
	it('queues IDs and channels only', async () => {
		const queue = { send: vi.fn(async () => undefined) };
		expect(await enqueueReportAdded(queue, { userId: USER_ID, reportId: DEVICE_ID, channels: ['push', 'push', 'telegram'] })).toBe(
			true
		);
		expect(queue.send).toHaveBeenCalledWith({
			kind: 'report_added',
			userId: USER_ID,
			reportId: DEVICE_ID,
			channels: ['push', 'telegram']
		});
	});

	it('never throws', async () => {
		const queue = { send: vi.fn(async () => Promise.reject(new Error('down'))) };
		expect(await enqueueReportAdded(queue, { userId: USER_ID, reportId: DEVICE_ID, channels: ['push'] })).toBe(false);
		expect(await enqueueReportAdded(undefined, { userId: USER_ID, reportId: DEVICE_ID, channels: ['push'] })).toBe(false);
		expect(await enqueueReportAdded(queue, { userId: USER_ID, reportId: DEVICE_ID, channels: [] })).toBe(false);
	});
});
