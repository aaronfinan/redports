import { defineEnvVars } from '@sveltejs/kit/env';

/**
 * A value the build needs. Unit tests run without one, so only there an
 * unset value becomes an empty string.
 */
function required(value: string | undefined): string {
	if (value) return value;
	const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
	if (env?.VITEST) return '';
	throw new Error('Value is missing. Set it in the environment or in apps/web/.env.');
}

/**
 * Build-time public values, read through `$app/env/public` (SvelteKit 3's
 * replacement for `$env/static/public`). `static: true` inlines them into the
 * bundle at build time, as `$env/static/public` did. Worker secrets are not
 * listed here: they come from the Cloudflare env (see src/lib/server/env.ts).
 */
export const variables = defineEnvVars({
	PUBLIC_SUPABASE_URL: {
		public: true,
		static: true,
		description: 'Supabase project URL.',
		schema: required
	},
	PUBLIC_SUPABASE_ANON_KEY: {
		public: true,
		static: true,
		description: 'Supabase publishable (anon) key.',
		schema: required
	},
	PUBLIC_VAPID_PUBLIC_KEY: {
		public: true,
		static: true,
		description: "Web Push public key. Must equal the ingest Worker's VAPID_PUBLIC_KEY.",
		schema: required
	},
	PUBLIC_TURNSTILE_SITE_KEY: {
		public: true,
		static: true,
		description: 'Cloudflare Turnstile site key. Captcha is off when unset.',
		schema: (value) => value?.trim() ?? ''
	}
});
