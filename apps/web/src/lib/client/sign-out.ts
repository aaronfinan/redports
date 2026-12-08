/**
 * Client-side steps before the session ends. The POST to
 * /auth/logout happens after these, so a failure here never blocks signing
 * out.
 */

import { clearUserHistory } from '$lib/client/history';
import { unsubscribeThisDevice } from '$lib/client/push';

/** Default answer to "Also remove sales history from this device?". */
export function defaultRemoveHistory(standalone: boolean): boolean {
	// The installed app is usually the owner's own phone; a browser tab may be a shared computer.
	return !standalone;
}

export async function beforeSignOut(options: { userId: string; removeHistory: boolean }): Promise<void> {
	// Stop this account's figures reaching this device's lock screen first.
	// Bounded, so a slow network never holds up signing out.
	try {
		await Promise.race([unsubscribeThisDevice(), new Promise((resolve) => setTimeout(resolve, 4000))]);
	} catch {
		// Still sign out; the subscription dies with the session at send time.
	}

	if (options.removeHistory) {
		try {
			await clearUserHistory(options.userId);
		} catch {
			// No IndexedDB (private mode) or it failed: still sign out.
		}
	}
}
