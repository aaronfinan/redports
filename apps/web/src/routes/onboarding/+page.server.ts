import type { PageServerLoad } from "./$types";

/**
 * Welcome and install step: sign up → here → dashboard → "Add
 * your first report". No channel choice: delivery is chosen per report.
 * Installing first makes iPhone notifications possible later.
 */
export const load: PageServerLoad = async () => ({});
