import type { SubmitFunction } from '@sveltejs/kit';
import * as publicEnv from '$env/static/public';
import { TURNSTILE_ORIGIN } from '$lib/csp';

/**
 * Cloudflare Turnstile site key, set at build time. Empty or missing (local
 * dev, previews) means no widget and no token: Supabase only demands one
 * when CAPTCHA protection is turned on for that project.
 */
export const TURNSTILE_SITE_KEY: string =
	(publicEnv as Record<string, string | undefined>).PUBLIC_TURNSTILE_SITE_KEY?.trim() ?? '';

export const TURNSTILE_SCRIPT_URL = `${TURNSTILE_ORIGIN}/turnstile/v0/api.js?render=explicit`;

/** The subset of window.turnstile this app uses. */
export interface TurnstileApi {
	render(container: HTMLElement, options: Record<string, unknown>): string | undefined;
	reset(widgetId: string): void;
	remove(widgetId: string): void;
}

declare global {
	interface Window {
		turnstile?: TurnstileApi;
	}
}

let scriptPromise: Promise<TurnstileApi> | null = null;

/** Loads the Turnstile script once, only on pages that render the widget. */
export function loadTurnstile(): Promise<TurnstileApi> {
	if (window.turnstile) return Promise.resolve(window.turnstile);
	if (scriptPromise) return scriptPromise;

	scriptPromise = new Promise<TurnstileApi>((resolve, reject) => {
		const script = document.createElement('script');
		script.src = TURNSTILE_SCRIPT_URL;
		script.async = true;
		script.onload = () => {
			if (window.turnstile) resolve(window.turnstile);
			else reject(new Error('Turnstile did not initialise'));
		};
		script.onerror = () => reject(new Error('Turnstile failed to load'));
		document.head.appendChild(script);
	}).catch((error: unknown) => {
		// Allow a later retry (e.g. after the connection comes back).
		scriptPromise = null;
		throw error;
	});

	return scriptPromise;
}

export type CaptchaStatus = 'off' | 'loading' | 'ready' | 'error';

const DEFAULT_WAIT_MS = 15_000;

/**
 * Shared CAPTCHA state for one page. A single widget feeds every auth form
 * on the page; each submission spends the token, so the widget is reset
 * after every attempt.
 */
export class Captcha {
	readonly enabled: boolean;
	token = $state('');
	status = $state<CaptchaStatus>('off');
	/** Set when a submit is waiting on the check, so the page can say why. */
	waiting = $state(false);

	#waiters: Array<(token: string | null) => void> = [];
	#resetWidget: (() => void) | null = null;

	constructor(siteKey: string = TURNSTILE_SITE_KEY) {
		this.enabled = siteKey.length > 0;
		this.status = this.enabled ? 'loading' : 'off';
	}

	/** Called by the widget component. */
	attach(resetWidget: () => void): void {
		this.#resetWidget = resetWidget;
	}

	detach(): void {
		this.#resetWidget = null;
	}

	setToken(token: string): void {
		this.token = token;
		this.status = 'ready';
		this.waiting = false;
		this.#flush(token);
	}

	expire(): void {
		this.token = '';
		this.status = 'loading';
	}

	fail(): void {
		this.token = '';
		this.status = 'error';
		this.waiting = false;
		this.#flush(null);
	}

	/** Discards the spent token and asks Turnstile for a fresh one. */
	reset(): void {
		if (!this.enabled) return;
		this.token = '';
		this.status = 'loading';
		this.#resetWidget?.();
	}

	/**
	 * The token to send with a form. Resolves to '' when CAPTCHA is off, to a
	 * token as soon as one is available, or to null if none arrives in time
	 * (the caller should cancel the submit; `status`/`waiting` explain why).
	 */
	tokenForSubmit(timeoutMs = DEFAULT_WAIT_MS): Promise<string | null> {
		if (!this.enabled) return Promise.resolve('');
		if (this.token) return Promise.resolve(this.token);
		if (this.status === 'error') return Promise.resolve(null);

		this.waiting = true;
		return new Promise((resolve) => {
			const timer = setTimeout(() => {
				this.#waiters = this.#waiters.filter((waiter) => waiter !== done);
				resolve(null);
			}, timeoutMs);
			const done = (token: string | null) => {
				clearTimeout(timer);
				resolve(token);
			};
			this.#waiters.push(done);
		});
	}

	#flush(token: string | null): void {
		const waiters = this.#waiters;
		this.#waiters = [];
		for (const waiter of waiters) waiter(token);
	}
}

/**
 * `use:enhance` submit function for auth forms: waits for the security
 * check, sends its token as `captchaToken`, and resets the widget afterwards
 * because each token works once. With CAPTCHA off it just submits.
 */
export function submitWithCaptcha(
	captcha: Captcha,
	setSubmitting: (submitting: boolean) => void = () => {}
): SubmitFunction {
	return async ({ formData, cancel }) => {
		setSubmitting(true);
		const token = await captcha.tokenForSubmit();
		if (token === null) {
			setSubmitting(false);
			cancel();
			return;
		}
		if (token) formData.set('captchaToken', token);
		return async ({ update }) => {
			setSubmitting(false);
			captcha.reset();
			await update();
		};
	};
}
