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
			safeGetSession: () => Promise<{ session: Session | null; user: User | null }>;
			session: Session | null;
			user: User | null;
			pricingCurrency: BillingCurrency;
		}
		interface PageData {
			isAuthenticated: boolean;
		}
		// interface PageState {}
		interface Platform {
			env: Env;
			cf: CfProperties;
			ctx: ExecutionContext;
		}
	}
}

export {};
