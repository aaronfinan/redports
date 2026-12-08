<script lang="ts">
	import type { Snippet } from 'svelte';
	import BrandWordmark from '$lib/components/BrandWordmark.svelte';
	import TehoProductCredit from '$lib/components/TehoProductCredit.svelte';

	let { children }: { children: Snippet } = $props();
</script>

<div class="auth-shell">
	<BrandWordmark />
	<div class="auth-card panel">
		{@render children()}
	</div>
	<TehoProductCredit variant="compact" />
</div>

<style>
	.auth-shell {
		min-height: 100dvh;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: var(--space-8);
		padding: var(--space-6);
	}

	@media (max-width: 540px) {
		.auth-shell {
			justify-content: flex-start;
			padding: var(--space-8) var(--space-4);
		}

		.auth-card {
			padding: var(--space-5);
		}
	}

	.auth-card {
		width: 100%;
		max-width: 26rem;
	}
</style>
