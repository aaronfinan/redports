import { tipsEnabled } from "$lib/server/tips-enabled";
import type { LayoutServerLoad } from "./$types";

export const load: LayoutServerLoad = async ({ locals, platform }) => {
  return { isAuthenticated: Boolean(locals.user), tipsEnabled: tipsEnabled(platform) };
};
