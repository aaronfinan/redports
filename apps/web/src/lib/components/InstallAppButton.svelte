<script lang="ts">
	import { onMount } from 'svelte';
	import Sheet from '$lib/components/Sheet.svelte';
	import { installState } from '$lib/install.svelte';

	let {
		variant = 'sidebar'
	}: {
		/** sidebar: a plain button. banner: a dismissible card for the top of the dashboard. */
		variant?: 'sidebar' | 'banner';
	} = $props();

	const DISMISS_KEY = 'redports:install-banner-dismissed';

	let instructionsOpen = $state(false);
	let dismissed = $state(true);
	let busy = $state(false);

	onMount(() => {
		installState.start();
		try {
			dismissed = localStorage.getItem(DISMISS_KEY) === '1';
		} catch {
			dismissed = false;
		}
	});

	let visible = $derived(installState.available && (variant === 'sidebar' || !dismissed));

	async function handleInstall() {
		if (busy) return;
		busy = true;
		try {
			const result = await installState.install();
			if (result === 'instructions') instructionsOpen = true;
		} finally {
			busy = false;
		}
	}

	function dismiss() {
		dismissed = true;
		try {
			localStorage.setItem(DISMISS_KEY, '1');
		} catch {
			// Private mode etc.: the banner just comes back next visit.
		}
	}
</script>

{#if visible}
	{#if variant === 'banner'}
		<section class="install-banner panel" aria-label="Install the Redports app">
			<img src="/icon-192.png" alt="" width="40" height="40" class="install-banner-icon" />
			<div class="install-banner-copy">
				<p class="install-banner-title">Get the Redports app</p>
				<p class="install-banner-text">Open your reports from your home screen, full screen.</p>
			</div>
			<div class="install-banner-actions">
				<button class="btn btn-primary btn-sm" type="button" onclick={handleInstall} disabled={busy}>
					Install
				</button>
				<button class="btn btn-ghost btn-sm" type="button" onclick={dismiss}>Not now</button>
			</div>
		</section>
	{:else}
		<button class="btn btn-secondary btn-sm btn-block" type="button" onclick={handleInstall} disabled={busy}>
			<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
				<path
					d="M12 4v11m0 0l-4-4m4 4l4-4M5 19h14"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
					stroke-linecap="round"
					stroke-linejoin="round"
				/>
			</svg>
			Install app
		</button>
	{/if}
{/if}

<Sheet bind:open={instructionsOpen} title="Install Redports">
	<div class="install-steps">
		{#if installState.platform === 'ios'}
			<ol>
				<li>
					Tap <strong>Share</strong> <span class="aside">(the square with an arrow)</span>. If you can't see it, tap
					<strong>•••</strong> first, then <strong>Share</strong>.
				</li>
				<li>Scroll down and tap <strong>Add to Home Screen</strong>.</li>
				<li>Tap <strong>Add</strong>.</li>
			</ol>
			<p class="install-note">Works in Safari, and in Chrome on iOS. In other browsers, open redports.app in Safari first.</p>
		{:else if installState.platform === 'android'}
			<ol>
				<li>Tap Chrome's <strong>⋮</strong> menu, top right.</li>
				<li>Tap <strong>Install app</strong>, or <strong>Add to home screen</strong> and then <strong>Install</strong>.</li>
				<li>Confirm with <strong>Install</strong>.</li>
			</ol>
			<p class="install-note">Opened from Telegram or email? Use <strong>Open in Chrome</strong> first. Those in-app browsers can't install apps.</p>
		{:else}
			<ol>
				<li>Click the <strong>install icon</strong> at the right of the address bar, or open the browser's <strong>⋮</strong> menu.</li>
				<li>Choose <strong>Install Redports</strong> (in Chrome: <strong>Cast, save and share → Install page as app</strong>).</li>
			</ol>
			<p class="install-note">Works in Chrome and Edge. In Safari on a Mac, use <strong>File → Add to Dock</strong>.</p>
		{/if}

		<div class="sheet-actions">
			<button class="btn btn-primary" type="button" onclick={() => (instructionsOpen = false)}>Got it</button>
		</div>
		<p class="install-check"><a href="/install-check">No install option? Run the install check</a></p>
	</div>
</Sheet>

<style>
	.install-banner {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		flex-wrap: wrap;
		padding: var(--space-4);
		margin-bottom: var(--space-6);
	}

	.install-banner-icon {
		border-radius: var(--radius-md);
		flex: none;
	}

	.install-banner-copy {
		flex: 1 1 12rem;
		min-width: 0;
	}

	.install-banner-title {
		margin: 0;
		font-weight: 650;
		font-size: var(--text-sm);
	}

	.install-banner-text {
		margin: var(--space-1) 0 0;
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
	}

	.install-banner-actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
		min-width: 0;
	}

	.install-steps ol {
		margin: var(--space-3) 0 0;
		padding-left: var(--space-5);
		display: grid;
		gap: var(--space-2);
		font-size: var(--text-sm);
		line-height: 1.5;
	}

	.install-steps .aside {
		color: var(--color-ink-muted);
	}

	.install-note {
		margin: var(--space-4) 0 var(--space-5);
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
		line-height: 1.5;
	}

	.install-check {
		margin: var(--space-3) 0 0;
		text-align: center;
		font-size: var(--text-xs);
	}

	.install-check a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
	}
</style>
