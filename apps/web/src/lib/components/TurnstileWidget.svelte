<script lang="ts">
	import { onMount } from 'svelte';
	import { loadTurnstile, TURNSTILE_SITE_KEY, type Captcha } from '$lib/turnstile.svelte';

	let { captcha }: { captcha: Captcha } = $props();

	let container: HTMLDivElement | undefined = $state();

	onMount(() => {
		if (!captcha.enabled || !container) return;

		let widgetId: string | undefined;
		let destroyed = false;
		let api: Awaited<ReturnType<typeof loadTurnstile>> | undefined;

		loadTurnstile()
			.then((turnstile) => {
				if (destroyed || !container) return;
				api = turnstile;
				widgetId = turnstile.render(container, {
					sitekey: TURNSTILE_SITE_KEY,
					// Invisible unless Cloudflare needs the person to tick a box.
					appearance: 'interaction-only',
					size: 'flexible',
					theme: 'light',
					// The token travels in a hidden input per form instead.
					'response-field': false,
					callback: (token: string) => captcha.setToken(token),
					'expired-callback': () => captcha.expire(),
					'timeout-callback': () => captcha.expire(),
					'error-callback': () => {
						captcha.fail();
						// Returning true tells Turnstile the error was handled.
						return true;
					}
				});
				captcha.attach(() => {
					if (widgetId) turnstile.reset(widgetId);
				});
			})
			.catch(() => captcha.fail());

		return () => {
			destroyed = true;
			captcha.detach();
			if (api && widgetId) api.remove(widgetId);
		};
	});

	function retry() {
		captcha.reset();
		if (!captcha.enabled) return;
		// If the script itself never loaded, a reload is the simplest fix.
		if (typeof window !== 'undefined' && !window.turnstile) location.reload();
	}
</script>

{#if captcha.enabled}
	<div class="captcha">
		<div class="captcha-widget" bind:this={container}></div>
		<div class="captcha-status" aria-live="polite">
			{#if captcha.status === 'error'}
				<div class="callout callout-danger captcha-error" role="alert">
					<p>We couldn't run the security check. Check your connection and try again.</p>
					<button class="btn btn-secondary btn-sm" type="button" onclick={retry}>Try again</button>
				</div>
			{:else if captcha.waiting}
				<p class="field-hint captcha-hint">Finishing a quick security check…</p>
			{/if}
		</div>
	</div>
{/if}

<style>
	/* Takes no space while the check runs invisibly. */
	.captcha-status:not(:empty) {
		margin-block: var(--space-3);
	}

	.captcha-error {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-3);
	}

	.captcha-error p {
		margin: 0;
	}

	.captcha-error .btn {
		min-height: 44px;
	}

	.captcha-hint {
		margin: 0;
	}
</style>
