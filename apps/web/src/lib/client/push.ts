/**
 * Browser side of push notifications. Used by the pages and by
 * the service worker (`pushsubscriptionchange`), so it touches only
 * `navigator`, `fetch`, `localStorage` (guarded) and the service worker
 * registration: no DOM, no Svelte.
 */

/** Where this device's subscription row ID is kept, to mark "This device" in Account. */
export const DEVICE_ID_KEY = 'redports-push-device-id';

export type PushSupport =
	/** Push works here. */
	| 'supported'
	/** iPhone/iPad in a Safari tab: push only works from the Home Screen app. */
	| 'ios-install'
	/** No service worker / PushManager / Notification API. */
	| 'unsupported';

export type PushPermission = 'default' | 'granted' | 'denied';

export interface PushEnvironment {
	isIOS: boolean;
	standalone: boolean;
	hasServiceWorker: boolean;
	hasPushManager: boolean;
	hasNotification: boolean;
}

export function detectEnvironment(): PushEnvironment {
	if (typeof navigator === 'undefined' || typeof window === 'undefined') {
		return { isIOS: false, standalone: false, hasServiceWorker: false, hasPushManager: false, hasNotification: false };
	}
	const ua = navigator.userAgent;
	const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
	const standalone =
		window.matchMedia?.('(display-mode: standalone)').matches === true ||
		(navigator as Navigator & { standalone?: boolean }).standalone === true;
	return {
		isIOS,
		standalone,
		hasServiceWorker: 'serviceWorker' in navigator,
		hasPushManager: 'PushManager' in window,
		hasNotification: 'Notification' in window
	};
}

export function pushSupport(env: PushEnvironment = detectEnvironment()): PushSupport {
	// iOS only exposes Push to installed Home Screen apps (16.4+).
	if (env.isIOS && !env.standalone) return 'ios-install';
	if (!env.hasServiceWorker || !env.hasPushManager || !env.hasNotification) return 'unsupported';
	return 'supported';
}

export function currentPermission(): PushPermission {
	if (typeof Notification === 'undefined') return 'default';
	return Notification.permission as PushPermission;
}

export function urlBase64ToUint8Array(value: string): Uint8Array<ArrayBuffer> {
	const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4);
	const binary = atob(padded);
	const bytes = new Uint8Array(new ArrayBuffer(binary.length));
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
	return bytes;
}

/** True when a subscription was made with this application server key. */
export function sameKey(existing: ArrayBuffer | null | undefined, publicKey: string): boolean {
	if (!existing) return false;
	const a = new Uint8Array(existing);
	const b = urlBase64ToUint8Array(publicKey);
	if (a.byteLength !== b.byteLength) return false;
	for (let i = 0; i < a.byteLength; i++) if (a[i] !== b[i]) return false;
	return true;
}

function rememberDeviceId(id: string | null) {
	try {
		if (typeof localStorage === 'undefined') return;
		if (id) localStorage.setItem(DEVICE_ID_KEY, id);
		else localStorage.removeItem(DEVICE_ID_KEY);
	} catch {
		// Storage blocked: only the "This device" marker is lost.
	}
}

export function storedDeviceId(): string | null {
	try {
		return typeof localStorage === 'undefined' ? null : localStorage.getItem(DEVICE_ID_KEY);
	} catch {
		return null;
	}
}

async function postJson(path: string, body: unknown): Promise<Response> {
	return fetch(path, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		credentials: 'same-origin',
		body: JSON.stringify(body)
	});
}

async function errorMessage(response: Response, fallback: string): Promise<string> {
	try {
		const body = (await response.json()) as { error?: unknown };
		return typeof body.error === 'string' ? body.error : fallback;
	} catch {
		return fallback;
	}
}

/** Saves a subscription on the server; returns the row ID. */
export async function saveSubscription(subscription: PushSubscription): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
	const json = subscription.toJSON();
	let response: Response;
	try {
		response = await postJson('/api/push/subscribe', { endpoint: json.endpoint, keys: json.keys });
	} catch {
		return { ok: false, error: "You're offline. Try again when you're connected." };
	}
	if (!response.ok) return { ok: false, error: await errorMessage(response, "Couldn't save this device. Try again.") };
	const body = (await response.json().catch(() => ({}))) as { id?: unknown };
	const id = typeof body.id === 'string' ? body.id : '';
	rememberDeviceId(id || null);
	return { ok: true, id };
}

async function registration(): Promise<ServiceWorkerRegistration | null> {
	if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
	try {
		// Waits for the SvelteKit-registered worker; bounded so a broken SW can't hang the UI.
		return await Promise.race([
			navigator.serviceWorker.ready,
			new Promise<null>((resolve) => setTimeout(() => resolve(null), 8000))
		]);
	} catch {
		return null;
	}
}

export async function getSubscription(): Promise<PushSubscription | null> {
	const reg = await registration();
	try {
		return (await reg?.pushManager.getSubscription()) ?? null;
	} catch {
		return null;
	}
}

export type EnableResult =
	| { ok: true; id: string }
	| { ok: false; reason: 'unsupported' | 'denied' | 'dismissed' | 'error'; error: string };

/**
 * Turns notifications on for this device. Must be called straight from a
 * click/submit handler: the tap is the permission gesture iOS requires, so
 * `requestPermission()` is the first await.
 */
export async function enableNotifications(publicKey: string): Promise<EnableResult> {
	if (pushSupport() !== 'supported') {
		return { ok: false, reason: 'unsupported', error: "This browser can't show notifications." };
	}
	let permission: NotificationPermission;
	try {
		permission = await Notification.requestPermission();
	} catch {
		return { ok: false, reason: 'error', error: "Couldn't ask for permission. Try again." };
	}
	if (permission === 'denied') {
		return { ok: false, reason: 'denied', error: 'Notifications are blocked for Redports.' };
	}
	if (permission !== 'granted') {
		return { ok: false, reason: 'dismissed', error: 'Notifications weren’t turned on.' };
	}
	if (!publicKey) {
		return { ok: false, reason: 'error', error: "Notifications aren't set up yet. Try again later." };
	}

	const reg = await registration();
	if (!reg) return { ok: false, reason: 'error', error: 'Redports is still installing. Reload and try again.' };
	try {
		let subscription = await reg.pushManager.getSubscription();
		if (subscription && !sameKey(subscription.options.applicationServerKey, publicKey)) {
			await subscription.unsubscribe();
			subscription = null;
		}
		subscription ??= await reg.pushManager.subscribe({
			userVisibleOnly: true,
			applicationServerKey: urlBase64ToUint8Array(publicKey)
		});
		const saved = await saveSubscription(subscription);
		return saved.ok ? saved : { ok: false, reason: 'error', error: saved.error };
	} catch {
		return { ok: false, reason: 'error', error: "Couldn't turn on notifications on this device. Try again." };
	}
}

/**
 * Re-syncs this device on every dashboard load (cheap; covers Safari, which
 * never fires pushsubscriptionchange, and a new sign-in session). Subscribes
 * again if the server's VAPID key changed. Does nothing unless permission
 * was already granted and a subscription exists: it never prompts.
 */
export async function syncSubscription(publicKey: string): Promise<'synced' | 'resubscribed' | 'none' | 'failed'> {
	if (pushSupport() !== 'supported' || currentPermission() !== 'granted' || !publicKey) return 'none';
	const reg = await registration();
	if (!reg) return 'none';
	try {
		let subscription = await reg.pushManager.getSubscription();
		if (!subscription) {
			rememberDeviceId(null);
			return 'none';
		}
		let state: 'synced' | 'resubscribed' = 'synced';
		if (!sameKey(subscription.options.applicationServerKey, publicKey)) {
			await subscription.unsubscribe();
			subscription = await reg.pushManager.subscribe({
				userVisibleOnly: true,
				applicationServerKey: urlBase64ToUint8Array(publicKey)
			});
			state = 'resubscribed';
		}
		const saved = await saveSubscription(subscription);
		return saved.ok ? state : 'failed';
	} catch {
		return 'failed';
	}
}

/**
 * Stops this device's notifications: removes the server row, then the
 * browser subscription. Used by sign-out and "Remove" for this device.
 */
export async function unsubscribeThisDevice(): Promise<void> {
	const subscription = await getSubscription();
	rememberDeviceId(null);
	if (!subscription) return;
	try {
		await postJson('/api/push/unsubscribe', { endpoint: subscription.endpoint });
	} catch {
		// Offline: the browser unsubscribe below still stops delivery, and the
		// server drops the row once the push service reports it gone.
	}
	try {
		await subscription.unsubscribe();
	} catch {
		// Already gone.
	}
}

export async function sendTestNotification(subscriptionId?: string | null): Promise<{ ok: true } | { ok: false; error: string }> {
	let response: Response;
	try {
		response = await postJson('/api/push/test', subscriptionId ? { subscriptionId } : {});
	} catch {
		return { ok: false, error: "You're offline. Try again when you're connected." };
	}
	if (response.ok) return { ok: true };
	return { ok: false, error: await errorMessage(response, "Couldn't send a test. Try again.") };
}
