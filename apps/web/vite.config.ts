import adapter from '@sveltejs/adapter-cloudflare';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';
import { csp } from './src/lib/csp.ts';

export default defineConfig({
	plugins: [
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			adapter: adapter(),
			// SvelteKit 3 replaced `$lib` with `#lib`; keep the existing imports working.
			alias: { $lib: 'src/lib' },
			csp
		})
	],
	test: {
		environment: 'node',
		include: ['src/**/*.test.ts']
	}
});
