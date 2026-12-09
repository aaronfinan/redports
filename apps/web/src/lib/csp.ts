import type { Config } from '@sveltejs/kit/vite';

/** Cloudflare Turnstile serves its script and challenge iframe from this origin. */
export const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';

/**
 * Content Security Policy for every page SvelteKit renders (the `csp` option).
 *
 * `mode: 'auto'` makes SvelteKit add a per-response nonce (or a hash, for
 * prerendered pages) to `script-src` for its own hydration script, so no
 * inline script is allowed otherwise. This is the main control protecting
 * on-device sales history in IndexedDB: an injected script could read it.
 *
 * `style-src-attr 'unsafe-inline'` is the one relaxation. SvelteKit's route
 * announcer and the app.html wrapper use inline `style` attributes, and
 * Svelte templates may too. Style attributes can't run script or load
 * resources from other origins (`img-src`/`font-src` still apply), so the
 * risk is limited to restyling. `<style>` elements stay locked to 'self'
 * through `style-src`.
 */
export const csp: NonNullable<Config['csp']> = {
	mode: 'auto',
	directives: {
		'default-src': ['self'],
		'script-src': ['self', TURNSTILE_ORIGIN],
		'style-src': ['self'],
		'style-src-attr': ['unsafe-inline'],
		'img-src': ['self', 'data:'],
		'font-src': ['self'],
		'connect-src': ['self'],
		'worker-src': ['self'],
		'manifest-src': ['self'],
		'frame-src': [TURNSTILE_ORIGIN],
		'object-src': ['none'],
		'base-uri': ['self'],
		'form-action': ['self'],
		'frame-ancestors': ['none']
	}
};
