import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { AppEnv } from "./env";

/**
 * Service-role Supabase client that bypasses RLS. Only used where there is
 * no authenticated user session to scope the request to: the Stripe webhook
 * (resolves users by stripe_customer_id), messaging webhooks (resolve users
 * by Telegram identity or phone number), and authenticated server actions
 * that must write telegram_* profile fields (e.g. unlinking Telegram).
 * Never expose this client or its key to the browser.
 */
export function createAdminClient(env: Pick<AppEnv, "SUPABASE_URL" | "SUPABASE_SERVICE_ROLE_KEY">): SupabaseClient {
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}
