<script lang="ts">
	import { formatTipAmount } from '@redports/core';
	import BrandWordmark from '$lib/components/BrandWordmark.svelte';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	const amount = $derived(
		data.amount !== null && data.currency ? formatTipAmount(data.amount, data.currency) : null
	);
</script>

<svelte:head>
	<title>{data.state === 'not_completed' ? 'Tip not completed' : 'Thank you'} - Redports</title>
</svelte:head>

<div class="thanks-shell">
	<header class="thanks-bar">
		<BrandWordmark />
	</header>

	<main class="thanks-main">
		<section class="panel thanks-card" aria-labelledby="thanks-title">
			{#if data.state === 'not_completed'}
				<h1 id="thanks-title">Your tip didn't go through</h1>
				<p class="prose">Nothing was charged. You can try again from the tip jar whenever you like.</p>
			{:else}
				<span class="thanks-mark" aria-hidden="true">
					<svg viewBox="0 0 24 24" width="28" height="28">
						<path
							d="M5 12.5 10 17.5 19 7.5"
							fill="none"
							stroke="currentColor"
							stroke-width="2.4"
							stroke-linecap="round"
							stroke-linejoin="round"
						/>
					</svg>
				</span>
				<h1 id="thanks-title">Thank you!</h1>
				{#if data.state === 'paid' && amount && data.monthly}
					<p class="prose">
						You're tipping <strong>{amount} a month</strong>. It helps keep Redports free. You can change or
						cancel it any time from Account → Tip jar.
					</p>
				{:else if data.state === 'paid' && amount}
					<p class="prose">Your <strong>{amount}</strong> tip has gone through. It helps keep Redports free.</p>
				{:else if data.state === 'processing'}
					<p class="prose">
						Your tip is being processed. Stripe will email your receipt once it's complete.
					</p>
				{:else}
					<p class="prose">
						Tips help keep Redports free. If your payment went through, Stripe will email a receipt.
					</p>
				{/if}
			{/if}

			<a href="/dashboard" class="btn btn-primary btn-block thanks-action">Back to your reports</a>
		</section>
	</main>
</div>

<style>
	.thanks-shell {
		min-height: 100dvh;
		display: flex;
		flex-direction: column;
		padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom)
			env(safe-area-inset-left);
	}

	.thanks-bar {
		display: flex;
		justify-content: center;
		padding: var(--space-6) var(--space-4) 0;
	}

	.thanks-main {
		flex: 1;
		display: flex;
		align-items: center;
		justify-content: center;
		padding: var(--space-6) var(--space-4) var(--space-10);
	}

	.thanks-card {
		width: 100%;
		max-width: 26rem;
		text-align: center;
	}

	.thanks-mark {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 3.5rem;
		height: 3.5rem;
		margin-bottom: var(--space-4);
		border-radius: var(--radius-full);
		background: var(--color-success-tint);
		color: var(--color-success);
	}

	h1 {
		font-size: var(--text-xl);
		text-wrap: balance;
		margin-bottom: var(--space-3);
	}

	.prose {
		margin: 0 auto;
		color: var(--color-ink-muted);
		text-wrap: pretty;
	}

	.prose strong {
		color: var(--color-ink);
	}

	.thanks-action {
		margin-top: var(--space-6);
		min-height: 48px;
	}

	@media (max-width: 540px) {
		.thanks-main {
			align-items: flex-start;
		}
	}
</style>
