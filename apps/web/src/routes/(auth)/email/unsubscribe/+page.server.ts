import { fail } from "@sveltejs/kit";
import { isUuid } from "$lib/server/passkeys";
import { requireEnv } from "$lib/server/env";
import { createAdminClient } from "$lib/server/supabase-admin";
import type { Actions, PageServerLoad } from "./$types";

/**
 * The link at the bottom of every broadcast email. It carries the account's
 * email_unsubscribe_token, so it works without signing in. Opening it
 * changes nothing (mail scanners open links); the button does.
 */

function adminClient() {
  return createAdminClient(requireEnv(["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]));
}

async function findByToken(token: string) {
  if (!isUuid(token)) return null;
  const { data, error } = await adminClient()
    .from("profiles")
    .select("id, email, broadcast_emails")
    .eq("email_unsubscribe_token", token)
    .maybeSingle();
  if (error) {
    console.error(`Unsubscribe lookup failed (${error.code ?? "unknown"}).`);
    return null;
  }
  return data as { id: string; email: string; broadcast_emails: boolean } | null;
}

export const load: PageServerLoad = async ({ url, setHeaders }) => {
  setHeaders({ "x-robots-tag": "noindex", "cache-control": "no-store" });
  const token = url.searchParams.get("token") ?? "";
  const profile = await findByToken(token);
  if (!profile) return { found: false as const, token: "" };
  return { found: true as const, token, email: profile.email, on: profile.broadcast_emails };
};

async function setFeatureEmails(request: Request, on: boolean) {
  const form = await request.formData();
  const token = String(form.get("token") ?? "");
  const profile = await findByToken(token);
  if (!profile) return fail(400, { error: "This link doesn't work any more. Change the setting on the Account page." });

  const { error } = await adminClient().from("profiles").update({ broadcast_emails: on }).eq("id", profile.id);
  if (error) {
    console.error(`Unsubscribe update failed (${error.code ?? "unknown"}).`);
    return fail(500, { error: "Couldn't save. Try again." });
  }
  return { saved: on ? ("on" as const) : ("off" as const) };
}

export const actions: Actions = {
  off: async ({ request }) => setFeatureEmails(request, false),
  on: async ({ request }) => setFeatureEmails(request, true),
};
