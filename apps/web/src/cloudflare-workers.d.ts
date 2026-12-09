// The parts of the Workers runtime module this app uses. SvelteKit 3's
// Cloudflare adapter passes bindings through `cloudflare:workers` rather than
// `event.platform` (the adapter emulates the module in dev). Declared here
// rather than by loading @cloudflare/workers-types globally, whose Request
// and Response types clash with the DOM ones the pages use.
declare module "cloudflare:workers" {
	export const env: Record<string, unknown>;
	export function waitUntil(promise: Promise<unknown>): void;
}
