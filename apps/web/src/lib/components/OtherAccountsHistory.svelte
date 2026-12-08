<script lang="ts">
	import { onMount } from 'svelte';
	import { clearOtherUsersHistory, historyAvailable, listOtherUserIds } from '$lib/client/history';

	/**
	 * Shared devices: if this device holds sales history from
	 * another Redports account, offer to remove it. Records are keyed by
	 * account, so they never mix, but nothing stops the other person's
	 * figures being read on a shared device.
	 */
	let { userId }: { userId: string } = $props();

	let otherCount = $state(0);
	let status = $state<'idle' | 'removing' | 'removed' | 'error'>('idle');

	const dismissKey = $derived(`redports-other-history-dismissed:${userId}`);

	onMount(() => {
		if (!historyAvailable()) return;
		try {
			if (sessionStorage.getItem(dismissKey)) return;
		} catch {
			// Storage blocked: ask anyway.
		}
		listOtherUserIds(userId)
			.then((ids) => (otherCount = ids.length))
			.catch(() => (otherCount = 0));
	});

	function keep() {
		otherCount = 0;
		try {
			sessionStorage.setItem(dismissKey, '1');
		} catch {
			// Fine: we just ask again next visit.
		}
	}

	async function remove() {
		status = 'removing';
		try {
			await clearOtherUsersHistory(userId);
			status = 'removed';
			otherCount = 0;
		} catch {
			status = 'error';
		}
	}
</script>

<div aria-live="polite">
	{#if otherCount > 0}
		<div class="callout callout-warning callout-flow other-history">
			<p>
				This device also has sales history from {otherCount === 1 ? 'another Redports account' : `${otherCount} other Redports accounts`}.
				Remove it if this device is shared.
			</p>
			{#if status === 'error'}
				<p class="other-error">Couldn't remove it. Try again.</p>
			{/if}
			<div class="other-actions">
				<button class="btn btn-primary btn-sm" type="button" onclick={remove} disabled={status === 'removing'}>
					{status === 'removing' ? 'Removing…' : 'Remove it'}
				</button>
				<button class="btn btn-ghost btn-sm" type="button" onclick={keep} disabled={status === 'removing'}>Keep</button>
			</div>
		</div>
	{:else if status === 'removed'}
		<div class="callout callout-success callout-flow">Removed sales history from other accounts on this device.</div>
	{/if}
</div>

<style>
	.other-history p {
		margin: 0;
	}

	.other-error {
		margin-top: var(--space-2) !important;
		color: var(--color-danger);
		font-weight: 600;
	}

	.other-actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
		margin-top: var(--space-3);
	}

	.other-actions .btn {
		min-height: 44px;
	}
</style>
