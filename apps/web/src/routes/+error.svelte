<script lang="ts">
	import BrandWordmark from '$lib/components/BrandWordmark.svelte';
	import ErrorPanel from '$lib/components/ErrorPanel.svelte';
</script>

<div class="error-shell">
	<header class="app-header">
		<div class="container app-header-inner">
			<BrandWordmark />
		</div>
	</header>

	<main class="container error-main">
		<ErrorPanel />
	</main>
</div>

<style>
	.error-shell {
		display: flex;
		flex-direction: column;
		min-height: 100dvh;
		padding-bottom: env(safe-area-inset-bottom);
	}

	.error-main {
		flex: 1;
		display: flex;
		align-items: flex-start;
		justify-content: center;
		padding-block: var(--space-12) var(--space-16);
	}

	@media (min-width: 640px) {
		.error-main {
			align-items: center;
		}
	}
</style>
