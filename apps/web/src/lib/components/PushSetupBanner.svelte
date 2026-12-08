<script lang="ts">
	import { onMount } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import NotificationSetup from '$lib/components/NotificationSetup.svelte';
	import { currentPermission, getSubscription } from '$lib/client/push';

	/**
	 * Shown on the dashboard when a report sends its daily update as a
	 * notification but no device is set up to receive it.
	 * Dismissible per account on this device.
	 */
	let { userId, reportCount }: { userId: string; reportCount: number } = $props();

	const dismissKey = $derived(`redports:push-banner-dismissed:${userId}`);
	let ready = $state(false);
	let dismissed = $state(true);

	onMount(() => {
		try {
			dismissed = localStorage.getItem(dismissKey) === '1';
		} catch {
			dismissed = false;
		}
		ready = true;
		// This device already has a subscription (e.g. after a password
		// change removed the rows): the layout's re-sync restores it.
		if (!dismissed && currentPermission() === 'granted') {
			void getSubscription().then((subscription) => {
				if (subscription) dismissed = true;
			});
		}
	});

	function dismiss() {
		dismissed = true;
		try {
			localStorage.setItem(dismissKey, '1');
		} catch {
			// Private mode: it comes back next visit.
		}
	}
</script>

{#if ready && !dismissed}
	<section class="push-banner panel" aria-labelledby="push-banner-title">
		<div class="push-banner-head">
			<svg class="push-banner-icon" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
				<path
					d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15L6 16Zm4 4a2 2 0 0 0 4 0"
					fill="none"
					stroke="currentColor"
					stroke-width="1.8"
					stroke-linecap="round"
					stroke-linejoin="round"
				/>
			</svg>
			<div class="push-banner-copy">
				<h2 id="push-banner-title" class="push-banner-title">No device gets your notifications yet</h2>
				<p class="push-banner-text">
					{reportCount === 1
						? '1 report sends its daily update as a notification.'
						: `${reportCount} reports send their daily updates as notifications.`}
					Set up notifications on this device to get {reportCount === 1 ? 'it' : 'them'}.
				</p>
			</div>
		</div>
		<div class="push-banner-actions">
			<NotificationSetup compact onchange={() => invalidateAll()} />
			<button class="btn btn-ghost btn-sm push-banner-dismiss" type="button" onclick={dismiss}>Not now</button>
		</div>
	</section>
{/if}

<style>
	.push-banner {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		padding: var(--space-4);
		margin-bottom: var(--space-6);
	}

	.push-banner-head {
		display: flex;
		align-items: flex-start;
		gap: var(--space-3);
	}

	.push-banner-icon {
		flex: none;
		color: var(--color-accent);
		margin-top: 2px;
	}

	.push-banner-copy {
		min-width: 0;
	}

	.push-banner-title {
		margin: 0;
		font-size: var(--text-sm);
		font-weight: 650;
		text-wrap: balance;
	}

	.push-banner-text {
		margin: var(--space-1) 0 0;
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
		text-wrap: pretty;
	}

	.push-banner-actions {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.push-banner-dismiss {
		align-self: center;
		min-height: 44px;
	}

	@media (min-width: 541px) {
		.push-banner-actions {
			flex-direction: row;
			align-items: flex-start;
			justify-content: space-between;
		}
	}
</style>
