// Shared state for "install Redports as an app".
//
// How each browser installs (checked December 2026):
// - Desktop Chrome/Edge 158+: navigator.install() opens the install dialog
//   straight from a click (Web Install API). Needs the manifest "id".
// - Chrome on Android: no navigator.install yet. Chrome fires
//   beforeinstallprompt once the visitor has tapped the page and spent ~30s
//   on it; we keep that event (app.html) and call prompt() from the button.
// - Safari on iPhone/iPad: no API at all. We show Share > Add to Home Screen.
// Anything else falls back to step-by-step instructions, so the button never
// does nothing.

interface BeforeInstallPromptEvent extends Event {
	prompt(): Promise<void>;
	userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

declare global {
	interface Window {
		__redportsInstallPrompt?: BeforeInstallPromptEvent | null;
	}
	interface Navigator {
		install?: (options?: { manifest?: string; manifestId?: string }) => Promise<unknown>;
		standalone?: boolean;
	}
}

export type Platform = 'ios' | 'android' | 'desktop';
export type InstallResult = 'installed' | 'dismissed' | 'instructions';

class InstallState {
	ready = $state(false);
	standalone = $state(false);
	installed = $state(false);
	canPrompt = $state(false);
	platform = $state<Platform>('desktop');

	#started = false;

	start() {
		if (this.#started || typeof window === 'undefined') return;
		this.#started = true;

		const ua = navigator.userAgent;
		const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
		this.platform = isIOS ? 'ios' : /Android/i.test(ua) ? 'android' : 'desktop';

		const standaloneQuery = window.matchMedia('(display-mode: standalone)');
		const updateStandalone = () => {
			this.standalone = standaloneQuery.matches || navigator.standalone === true;
		};
		updateStandalone();
		standaloneQuery.addEventListener('change', updateStandalone);

		const updatePrompt = () => {
			this.canPrompt = Boolean(window.__redportsInstallPrompt) || typeof navigator.install === 'function';
		};
		updatePrompt();
		window.addEventListener('redports:installable', updatePrompt);
		window.addEventListener('redports:installed', () => {
			this.installed = true;
			updatePrompt();
		});

		this.ready = true;
	}

	/** Visible unless we're already running as the installed app. */
	get available() {
		return this.ready && !this.standalone && !this.installed;
	}

	/** Must be called straight from a click handler (user activation). */
	async install(): Promise<InstallResult> {
		if (typeof navigator.install === 'function') {
			try {
				await navigator.install();
				return 'installed';
			} catch (error) {
				const name = (error as DOMException)?.name;
				if (name === 'AbortError') return 'dismissed';
				// DataError / NotAllowedError etc.: fall through to the next route.
			}
		}

		const deferred = window.__redportsInstallPrompt;
		if (deferred) {
			try {
				await deferred.prompt();
				const { outcome } = await deferred.userChoice;
				// A prompt event can only be used once.
				window.__redportsInstallPrompt = null;
				this.canPrompt = typeof navigator.install === 'function';
				if (outcome === 'accepted') {
					this.installed = true;
					return 'installed';
				}
				return 'dismissed';
			} catch {
				window.__redportsInstallPrompt = null;
				this.canPrompt = typeof navigator.install === 'function';
			}
		}

		return 'instructions';
	}
}

export const installState = new InstallState();
