<script lang="ts">
	import ErrorPanel from '$lib/components/ErrorPanel.svelte';
</script>

<!-- Inside the app shell, so the tab bar and top bar stay put. -->
<div class="dash-error">
	<ErrorPanel inApp />
</div>

<style>
	.dash-error {
		padding-block: var(--space-6) var(--space-12);
	}
</style>
