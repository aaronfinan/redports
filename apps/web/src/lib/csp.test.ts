import { describe, expect, it } from 'vitest';
import { csp, TURNSTILE_ORIGIN } from './csp';

const directives = csp.directives ?? {};

describe('kit.csp', () => {
	it('lets SvelteKit add nonces or hashes for its own scripts', () => {
		expect(csp.mode).toBe('auto');
	});

	it('allows no inline or eval script', () => {
		const scriptSrc = directives['script-src'] ?? [];
		expect(scriptSrc).toContain('self');
		expect(scriptSrc).not.toContain('unsafe-inline');
		expect(scriptSrc).not.toContain('unsafe-eval');
		// Turnstile is the only other origin allowed to run script.
		expect(scriptSrc.filter((source) => source !== 'self')).toEqual([TURNSTILE_ORIGIN]);
	});

	it('keeps <style> elements to same-origin files', () => {
		expect(directives['style-src']).toEqual(['self']);
	});

	it('keeps data and workers same-origin', () => {
		expect(directives['default-src']).toEqual(['self']);
		expect(directives['connect-src']).toEqual(['self']);
		expect(directives['worker-src']).toEqual(['self']);
		expect(directives['img-src']).toEqual(['self', 'data:']);
		expect(directives['object-src']).toEqual(['none']);
	});

	it('keeps the framing, base and form protections', () => {
		expect(directives['frame-ancestors']).toEqual(['none']);
		expect(directives['base-uri']).toEqual(['self']);
		expect(directives['form-action']).toEqual(['self']);
		expect(directives['frame-src']).toEqual([TURNSTILE_ORIGIN]);
	});
});
