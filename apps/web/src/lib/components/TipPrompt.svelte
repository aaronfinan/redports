<script lang="ts">
	import { onMount } from 'svelte';
	import { afterNavigate, replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import { useTipJar } from '$lib/tip-jar.svelte';
	import { TIP_PROMPT_PARAM, type TipPrompt, type TipPromptTrigger } from '$lib/tip-prompt';

	/**
	 * Shows an automatic tip prompt the server says is due. It first tells
	 * the server it's being shown (so a reload or a second tab won't show it
	 * again), then opens the dashboard's tip jar. Renders nothing itself.
	 */
	let { prompt }: { prompt: { prompt: TipPrompt; trigger: TipPromptTrigger } | null } = $props();

	const tipJar = useTipJar();

	// Drop ?tip=prompt so reloading or sharing the URL is clean. After the
	// first navigation: on a cold load the router isn't ready during onMount,
	// and replaceState would throw (and skip the prompt below).
	afterNavigate(() => {
		if (!page.url.searchParams.has(TIP_PROMPT_PARAM)) return;
		const url = new URL(page.url.href);
		url.searchParams.delete(TIP_PROMPT_PARAM);
		try {
			replaceState(url, page.state);
		} catch {
			// Cosmetic only.
		}
	});

	onMount(() => {
		if (!prompt || !tipJar) return;
		const controller = new AbortController();
		const due = prompt;

		void (async () => {
			try {
				const response = await fetch('/api/tips/prompt', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ prompt: due.prompt, trigger: due.trigger }),
					signal: controller.signal
				});
				if (!response.ok) return;
				const body = (await response.json()) as { show?: boolean };
				if (body.show) tipJar.open();
			} catch {
				// A prompt is optional: if it fails, say nothing.
			}
		})();

		return () => controller.abort();
	});
</script>
