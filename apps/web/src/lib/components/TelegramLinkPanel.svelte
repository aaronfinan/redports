<script lang="ts">
	import { onMount } from 'svelte';
	import QRCode from 'qrcode';

	/**
	 * Links this account's Telegram: a single-use deep link plus a
	 * QR code for when you're on a computer. Checks again by itself when you
	 * come back from Telegram, so "I've connected" is only a fallback.
	 * Used by the report page's Delivery card and Account → Telegram.
	 */
	let {
		autoStart = false,
		intro = '',
		secondary = false,
		onlinked
	}: {
		/** Inside a card whose own primary action is something else (e.g. Save). */
		secondary?: boolean;
		/** Create the link straight away instead of showing "Connect Telegram". */
		autoStart?: boolean;
		/** Optional sentence above the steps. */
		intro?: string;
		onlinked?: (username: string | null) => void;
	} = $props();

	type View = 'idle' | 'creating' | 'ready' | 'linked';

	let view = $state<View>('idle');
	let url = $state('');
	let qr = $state('');
	let qrOpen = $state(false);
	let checking = $state(false);
	let message = $state('');
	let tone = $state<'info' | 'error' | 'success'>('info');

	async function post(path: string): Promise<Record<string, unknown> | null> {
		try {
			const response = await fetch(path, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				credentials: 'same-origin',
				body: '{}'
			});
			const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
			if (!response.ok) {
				tone = 'error';
				message = typeof body.error === 'string' ? body.error : 'Something went wrong. Try again.';
				return null;
			}
			return body;
		} catch {
			tone = 'error';
			message = "Offline. Try again once connected.";
			return null;
		}
	}

	function linked(username: string | null) {
		view = 'linked';
		tone = 'success';
		message = username ? `Telegram is connected as @${username}.` : 'Telegram is connected.';
		onlinked?.(username);
	}

	async function createLink() {
		if (view === 'creating') return;
		view = 'creating';
		message = '';
		const body = await post('/api/telegram/link');
		if (!body) {
			view = url ? 'ready' : 'idle';
			return;
		}
		if (body.linked === true) {
			linked(typeof body.username === 'string' ? body.username : null);
			return;
		}
		url = typeof body.url === 'string' ? body.url : '';
		view = url ? 'ready' : 'idle';
		qr = '';
		if (url) {
			try {
				qr = await QRCode.toDataURL(url, { width: 192, margin: 1, color: { dark: '#1f1a19', light: '#ffffff' } });
			} catch {
				qr = '';
			}
		}
	}

	async function check(quiet = false) {
		if (checking || view === 'linked') return;
		checking = true;
		if (!quiet) message = '';
		const body = await post('/api/telegram/status');
		checking = false;
		if (!body) return;
		if (body.linked === true) {
			linked(typeof body.username === 'string' ? body.username : null);
		} else if (!quiet) {
			tone = 'error';
			message = 'Not connected yet. Open the bot, tap Start, then come back here.';
		}
	}

	onMount(() => {
		qrOpen = window.matchMedia?.('(min-width: 700px)').matches ?? false;
		if (autoStart) void createLink();
		const onVisible = () => {
			if (document.visibilityState === 'visible' && view === 'ready') void check(true);
		};
		document.addEventListener('visibilitychange', onVisible);
		return () => document.removeEventListener('visibilitychange', onVisible);
	});
</script>

<div class="tg-panel">
	{#if view === 'linked'}
		<p class="tg-done"><span class="tg-dot" aria-hidden="true"></span>{message}</p>
	{:else if view === 'ready'}
		{#if intro}<p class="tg-intro">{intro}</p>{/if}
		<ol class="tg-steps">
			<li><span class="tg-num" aria-hidden="true">1</span><span>Open the Redports bot in Telegram.</span></li>
			<li><span class="tg-num" aria-hidden="true">2</span><span>Tap <strong>Start</strong> in the chat.</span></li>
			<li><span class="tg-num" aria-hidden="true">3</span><span>Then come back here. The connection is checked automatically.</span></li>
		</ol>
		<a class="btn {secondary ? 'btn-secondary' : 'btn-primary'} tg-open" href={url} target="_blank" rel="noreferrer">
			Open Telegram
			<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true">
				<path d="M7 4h9v9M16 4 8 12M14 10v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
			</svg>
		</a>
		<details class="tg-qr" bind:open={qrOpen}>
			<summary>
				On a computer? Scan with your phone
				<svg class="tg-qr-chevron" viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"
					><path d="M5 7.5 10 12.5 15 7.5" /></svg
				>
			</summary>
			{#if qr}
				<img src={qr} alt="QR code that opens the Redports bot in Telegram" width="192" height="192" />
			{:else}
				<p class="tg-muted">QR code unavailable. Use Open Telegram instead.</p>
			{/if}
		</details>
		<div class="tg-actions">
			<button class="btn btn-secondary" type="button" onclick={() => check()} disabled={checking} aria-busy={checking}>
				{checking ? 'Checking…' : 'I’ve connected Telegram'}
			</button>
			<button class="btn btn-ghost btn-sm" type="button" onclick={createLink}>Get a new link</button>
		</div>
		<p class="tg-muted">The link works once and expires in 15 minutes.</p>
	{:else}
		{#if intro}<p class="tg-intro">{intro}</p>{/if}
		<button
			class="btn {secondary ? 'btn-secondary' : 'btn-primary'} tg-open"
			type="button"
			onclick={createLink}
			disabled={view === 'creating'}
			aria-busy={view === 'creating'}
		>
			{view === 'creating' ? 'Creating secure link…' : 'Connect Telegram'}
		</button>
	{/if}

	<p class="tg-status" class:is-error={tone === 'error'} class:is-success={tone === 'success' && view !== 'linked'} aria-live="polite">
		{view === 'linked' ? '' : message}
	</p>
</div>

<style>
	.tg-panel {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-3);
	}

	.tg-intro {
		margin: 0;
		max-width: 60ch;
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}

	.tg-steps {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.tg-steps li {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}

	.tg-steps strong {
		color: var(--color-ink);
	}

	.tg-num {
		width: 1.75rem;
		height: 1.75rem;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex: none;
		border-radius: var(--radius-full);
		background: var(--color-surface-sunken);
		color: var(--color-ink);
		font-size: var(--text-xs);
		font-weight: 700;
	}

	.tg-open {
		min-height: 48px;
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
	}

	.tg-open svg {
		fill: none;
		stroke: currentColor;
		stroke-width: 1.6;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	.tg-qr {
		width: 100%;
	}

	.tg-qr summary {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		list-style: none;
		min-height: 44px;
		cursor: pointer;
		font-size: var(--text-sm);
		font-weight: 600;
		color: var(--color-ink-muted);
	}

	.tg-qr summary::-webkit-details-marker {
		display: none;
	}

	.tg-qr-chevron {
		fill: none;
		stroke: currentColor;
		stroke-width: 2;
		stroke-linecap: round;
		stroke-linejoin: round;
		transition: transform var(--duration-fast) var(--ease-out-quart);
	}

	.tg-qr[open] .tg-qr-chevron {
		transform: rotate(180deg);
	}

	@media (prefers-reduced-motion: reduce) {
		.tg-qr-chevron {
			transition: none;
		}
	}

	.tg-qr summary:focus-visible {
		outline: 2px solid var(--color-accent);
		outline-offset: 2px;
		border-radius: var(--radius-sm);
	}

	.tg-qr img {
		display: block;
		width: 192px;
		height: 192px;
		margin-top: var(--space-2);
		padding: var(--space-2);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md);
		background: #fff;
	}

	.tg-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
	}

	.tg-actions .btn {
		min-height: 44px;
	}

	.tg-muted {
		margin: 0;
		font-size: var(--text-xs);
		color: var(--color-ink-faint);
	}

	.tg-done {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		margin: 0;
		font-weight: 600;
	}

	.tg-dot {
		width: 0.5rem;
		height: 0.5rem;
		flex: none;
		border-radius: var(--radius-full);
		background: var(--color-success);
	}

	.tg-status {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}

	.tg-status:empty {
		display: none;
	}

	.tg-status.is-error {
		color: var(--color-danger);
		font-weight: 600;
	}

	.tg-status.is-success {
		color: var(--color-success);
		font-weight: 600;
	}

	@media (max-width: 540px) {
		.tg-open {
			width: 100%;
			justify-content: center;
		}
	}
</style>
