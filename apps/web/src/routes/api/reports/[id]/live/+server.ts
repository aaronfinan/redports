import { requireEnv } from "$lib/server/env";
import { handleLiveReportRequest } from "$lib/server/live-endpoint";
import { createAdminClient } from "$lib/server/supabase-admin";
import type { RequestHandler } from "./$types";

/** Live Red61 figures for one report. See $lib/server/live-endpoint.ts. */
export const POST: RequestHandler = ({ request, params, locals, platform }) =>
  handleLiveReportRequest({
    request,
    reportId: params.id,
    userId: locals.user?.id ?? null,
    userClient: locals.supabase,
    getAdmin: () => {
      const env = requireEnv(platform, ["CRED_ENCRYPTION_KEY", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);
      return { admin: createAdminClient(env), credentialEncryptionKey: env.CRED_ENCRYPTION_KEY };
    },
  });
