<script lang="ts">
	import { onMount } from 'svelte';
	import BrandWordmark from '$lib/components/BrandWordmark.svelte';
	import InstallAppButton from '$lib/components/InstallAppButton.svelte';
	import { installState } from '$lib/install.svelte';

	onMount(() => installState.start());

	const inApp = $derived(installState.standalone || installState.installed);
</script>

<svelte:head>
	<title>Welcome - Redports</title>
</svelte:head>

<div class="welcome">
	<header class="welcome-bar">
		<BrandWordmark />
	</header>

	<main class="welcome-body" id="main">
		<h1>Welcome to Redports</h1>
		<p class="lede">Your Red61 sales on your phone: live in the app, with a daily notification.</p>

		<ol class="welcome-steps">
			<li>
				<span class="step-num" aria-hidden="true">1</span>
				<div class="step-copy">
					<h2>Install Redports on your phone</h2>
					{#if inApp}
						<p class="step-done"><span class="done-dot" aria-hidden="true"></span>You're using the app. Nice.</p>
					{:else}
						<p>
							It opens from your home screen like any app, keeps your sales history on the phone, and on iPhone it's
							what makes notifications possible.
						</p>
						<div class="step-action">
							<InstallAppButton />
						</div>
						<p class="step-note">On a computer now? Open redports.app on your phone later and install it there.</p>
					{/if}
				</div>
			</li>
			<li>
				<span class="step-num" aria-hidden="true">2</span>
				<div class="step-copy">
					<h2>Add your first report</h2>
					<p>
						Paste your Red61 shareable link and login. You'll choose how to get updates when you add a report: app
						notifications, Telegram, or just the dashboard.
					</p>
				</div>
			</li>
		</ol>
	</main>

	<footer class="welcome-foot">
		<a class="btn btn-primary btn-block welcome-continue" href="/dashboard">Continue</a>
	</footer>
</div>

<style>
	.welcome {
		min-height: 100dvh;
		display: flex;
		flex-direction: column;
		max-width: 34rem;
		margin-inline: auto;
		padding-inline: max(var(--space-5), env(safe-area-inset-left)) max(var(--space-5), env(safe-area-inset-right));
	}

	.welcome-bar {
		display: flex;
		align-items: center;
		min-height: 56px;
		padding-top: env(safe-area-inset-top);
	}

	.welcome-body {
		flex: 1;
		padding-block: var(--space-8) var(--space-6);
	}

	h1 {
		font-size: var(--text-2xl);
		letter-spacing: -0.01em;
		text-wrap: balance;
		margin-bottom: var(--space-3);
	}

	.lede {
		margin: 0 0 var(--space-8);
		color: var(--color-ink-muted);
		text-wrap: pretty;
	}

	.welcome-steps {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-6);
	}

	.welcome-steps li {
		display: grid;
		grid-template-columns: 2rem minmax(0, 1fr);
		gap: var(--space-3);
		align-items: start;
	}

	.step-num {
		width: 2rem;
		height: 2rem;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: var(--radius-full);
		background: var(--color-surface-sunken);
		font-size: var(--text-sm);
		font-weight: 700;
	}

	.step-copy h2 {
		font-size: var(--text-md);
		line-height: 2rem;
		margin: 0;
	}

	.step-copy p {
		margin: var(--space-1) 0 0;
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
		max-width: 52ch;
		text-wrap: pretty;
	}

	.step-action {
		margin-top: var(--space-3);
		max-width: 14rem;
	}

	.step-action :global(.btn) {
		min-height: 44px;
	}

	.step-copy .step-note {
		margin-top: var(--space-2);
		font-size: var(--text-xs);
		color: var(--color-ink-faint);
	}

	.step-copy .step-done {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		color: var(--color-ink);
		font-weight: 600;
	}

	.done-dot {
		width: 0.5rem;
		height: 0.5rem;
		border-radius: var(--radius-full);
		background: var(--color-success);
	}

	.welcome-foot {
		position: sticky;
		bottom: 0;
		padding: var(--space-4) 0 max(var(--space-4), env(safe-area-inset-bottom));
		background: var(--color-bg);
	}

	.welcome-continue {
		min-height: 48px;
	}
</style>
