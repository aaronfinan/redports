// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
import type { SupabaseClient, Session, User } from "@supabase/supabase-js";

import type { BillingCurrency } from "@redports/core";

declare global {
	namespace App {
		interface Error {
			message: string;
			/** Shown on error pages so support can find the matching log line. */
			requestId?: string;
		}
		interface Locals {
			requestId: string;
			/** Set-Cookie values produced by the Supabase client during this request. */
			setCookieHeaders: string[];
			supabase: SupabaseClient;
			/** PUBLIC_SUPABASE_URL and the anon key, for server calls made without the client (passkeys, $lib/server/passkeys). */
			supabaseAuth: { url: string; anonKey: string };
			safeGetSession: () => Promise<{ session: Session | null; user: User | null }>;
			session: Session | null;
			user: User | null;
			pricingCurrency: BillingCurrency;
		}
		interface PageData {
			isAuthenticated: boolean;
		}
		// interface PageState {}
		// No Platform: SvelteKit 3's Cloudflare adapter doesn't set
		// event.platform. Worker bindings come from `cloudflare:workers`
		// (see src/lib/server/env.ts) and `cf` is on the request.
	}
}

export {};
