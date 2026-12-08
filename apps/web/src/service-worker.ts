/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />
/// <reference types="@sveltejs/kit" />

// Service worker. It makes Redports installable, shows push notifications,
// and saves the totals a push carries to on-device history. It deliberately
// caches no pages, data or /api responses (everything behind /dashboard is
// per-user), only an offline fallback shown when a page can't be reached.

import { PUBLIC_VAPID_PUBLIC_KEY } from '$env/static/public';
import { saveDailyTotal } from '$lib/client/history';
import { saveSubscription, urlBase64ToUint8Array } from '$lib/client/push';
import { readPushPayload, safeNotificationUrl } from '$lib/client/sw-push';

const sw = self as unknown as ServiceWorkerGlobalScope;
const CACHE = 'redports-offline-v2';
// Cloudflare serves static/offline.html at /offline (/offline.html redirects).
const OFFLINE_URL = '/offline';

sw.addEventListener('install', (event) => {
	event.waitUntil(
		caches
			.open(CACHE)
			.then((cache) => cache.addAll([OFFLINE_URL, '/icon-192.png']))
			.then(() => sw.skipWaiting())
	);
});

sw.addEventListener('activate', (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
			.then(() => sw.clients.claim())
	);
});

sw.addEventListener('fetch', (event) => {
	// Only page navigations get the offline fallback; everything else goes
	// straight to the network untouched.
	if (event.request.mode !== 'navigate') return;

	event.respondWith(
		fetch(event.request).catch(async () => {
			const cached = await caches.match(OFFLINE_URL);
			return cached ?? new Response('You are offline.', { status: 503, headers: { 'Content-Type': 'text/plain' } });
		})
	);
});

// Push. Every push shows a notification, even a malformed one:
// iOS revokes subscriptions that receive pushes without one. When the push
// carries a report's totals, they're saved to this device's history under
// the account the push was sent for.
sw.addEventListener('push', (event) => {
	let data: unknown = null;
	try {
		data = event.data?.json() ?? null;
	} catch {
		data = null;
	}
	const display = readPushPayload(data, sw.location.origin);

	const shown = sw.registration.showNotification(display.title, {
		body: display.body,
		tag: display.tag,
		data: { url: display.url },
		icon: '/icon-192.png',
		badge: '/icon-192.png',
		lang: 'en',
		dir: 'ltr'
	});

	const saved = display.reading
		? saveDailyTotal(
				display.reading.userId,
				display.reading.reportId,
				display.reading,
				display.reading.timeZone
			).catch(() => undefined)
		: Promise.resolve();

	event.waitUntil(Promise.all([shown, saved]));
});

// Opens the report (or the dashboard). Only same-origin /dashboard URLs are
// accepted, whatever the notification data says.
sw.addEventListener('notificationclick', (event) => {
	event.notification.close();
	const target = safeNotificationUrl((event.notification.data as { url?: unknown } | null)?.url, sw.location.origin);

	event.waitUntil(
		(async () => {
			const windows = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true });
			const exact = windows.find((client) => client.url === target);
			if (exact) {
				await exact.focus();
				return;
			}
			const ours = windows.find((client) => new URL(client.url).origin === sw.location.origin);
			if (ours) {
				try {
					const navigated = await ours.navigate(target);
					await (navigated ?? ours).focus();
					return;
				} catch {
					// Not controlled by this worker yet: open a new window instead.
				}
			}
			await sw.clients.openWindow(target);
		})()
	);
});

// The browser rotated this device's subscription (Chrome and Firefox; Safari
// never fires this, so the dashboard also re-syncs on every load).
interface SubscriptionChangeEvent extends ExtendableEvent {
	readonly oldSubscription?: PushSubscription | null;
	readonly newSubscription?: PushSubscription | null;
}

sw.addEventListener('pushsubscriptionchange', (event) => {
	const change = event as SubscriptionChangeEvent;
	change.waitUntil(
		(async () => {
			try {
				const subscription =
					change.newSubscription ??
					(await sw.registration.pushManager.subscribe({
						userVisibleOnly: true,
						applicationServerKey: urlBase64ToUint8Array(PUBLIC_VAPID_PUBLIC_KEY)
					}));
				await saveSubscription(subscription);
				const old = change.oldSubscription;
				if (old && old.endpoint !== subscription.endpoint) {
					await fetch('/api/push/unsubscribe', {
						method: 'POST',
						headers: { 'Content-Type': 'application/json' },
						credentials: 'same-origin',
						body: JSON.stringify({ endpoint: old.endpoint })
					});
				}
			} catch {
				// Signed out or offline: the next dashboard visit re-syncs.
			}
		})()
	);
});
