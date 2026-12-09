/**
 * Report creation is two steps: step 1 saves the Red61 details;
 * step 2 is the report page with its Delivery card open, marked by
 * `?setup=1`. Shared by the server action and the page.
 */

export const SETUP_PARAM = "setup";

/** The report page as step 2 of setup. */
export function setupPath(reportId: string): string {
  return `/dashboard/reports/${encodeURIComponent(reportId)}?${SETUP_PARAM}=1`;
}

export function isSetupUrl(url: { searchParams: { get(name: string): string | null } }): boolean {
  return url.searchParams.get(SETUP_PARAM) === "1";
}
