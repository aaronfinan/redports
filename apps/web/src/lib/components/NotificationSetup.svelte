<script lang="ts">
	import { onMount } from 'svelte';
	import { PUBLIC_VAPID_PUBLIC_KEY } from '$env/static/public';
	import { requestPersistentStorage } from '$lib/client/history';
	import {
		currentPermission,
		detectEnvironment,
		enableNotifications,
		getSubscription,
		pushSupport,
		sendTestNotification,
		storedDeviceId
	} from '$lib/client/push';
	import InstallAppButton from '$lib/components/InstallAppButton.svelte';
	import { installState } from '$lib/install.svelte';

	/**
	 * Turns on push notifications for this device. Four states:
	 * can't (or iPhone in a Safari tab: install first), not yet on, on, and
	 * blocked. The "Turn on" tap is the permission gesture iOS needs, so the
	 * browser prompt is the first thing the click does.
	 */
	let {
		compact = false,
		secondary = false,
		label = 'Turn on notifications',
		onchange
	}: {
		/** Banner use: no test button, tighter copy. */
		compact?: boolean;
		/** Inside a card whose own primary action is something else (e.g. Save). */
		secondary?: boolean;
		/** The turn-on button's text. */
		label?: string;
		/** Called after this device is turned on (true). */
		onchange?: (enabled: boolean) => void;
	} = $props();

	type View = 'loading' | 'unsupported' | 'ios-install' | 'off' | 'on' | 'denied';

	let view = $state<View>('loading');
	let busy = $state(false);
	let testing = $state(false);
	let message = $state('');
	let tone = $state<'info' | 'success' | 'error'>('info');
	let isIOS = $state(false);
	let isMac = $state(false);

	async function refresh() {
		const env = detectEnvironment();
		isIOS = env.isIOS;
		isMac = typeof navigator !== 'undefined' && /Macintosh/.test(navigator.userAgent) && !env.isIOS;
		const support = pushSupport(env);
		if (support !== 'supported') {
			view = support;
			return;
		}
		const permission = currentPermission();
		if (permission === 'denied') {
			view = 'denied';
			return;
		}
		const subscription = permission === 'granted' ? await getSubscription() : null;
		view = subscription ? 'on' : 'off';
	}

	onMount(() => {
		installState.start();
		void refresh();
	});

	async function turnOn() {
		if (busy) return;
		busy = true;
		message = '';
		// requestPermission() runs first inside this click: the user gesture.
		const result = await enableNotifications(PUBLIC_VAPID_PUBLIC_KEY);
		busy = false;
		if (result.ok) {
			view = 'on';
			tone = 'success';
			message = 'Notifications are on for this device.';
			void requestPersistentStorage();
			onchange?.(true);
			return;
		}
		if (result.reason === 'denied') {
			view = 'denied';
			return;
		}
		if (result.reason === 'unsupported') {
			view = 'unsupported';
			return;
		}
		tone = 'error';
		message = result.error;
	}

	async function test() {
		if (testing) return;
		testing = true;
		message = '';
		const result = await sendTestNotification(storedDeviceId());
		testing = false;
		tone = result.ok ? 'success' : 'error';
		message = result.ok ? 'Test sent. It should arrive in a few seconds.' : result.error;
	}
</script>

<div class="notify" class:compact aria-busy={view === 'loading'}>
	{#if view === 'loading'}
		<p class="notify-text notify-muted">Checking this device…</p>
	{:else if view === 'ios-install'}
		<p class="notify-text">
			On iPhone and iPad, notifications work in the Redports app, not in a browser tab. Add it to your Home Screen
			(in Safari, or Chrome on iOS):
		</p>
		<ol class="notify-steps">
			<li>
				<span class="step-num" aria-hidden="true">1</span>
				<span>Tap <strong>Share</strong>&nbsp;<svg class="share-icon" viewBox="0 0 20 20" width="16" height="16" aria-label="(the square with an arrow)" role="img"
						><path d="M10 3v10M6.5 6.5 10 3l3.5 3.5M5 9H4v8h12V9h-1" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg
					> (or <strong>•••</strong> then <strong>Share</strong>).</span
				>
			</li>
			<li><span class="step-num" aria-hidden="true">2</span><span>Choose <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</span></li>
			<li>
				<span class="step-num" aria-hidden="true">3</span><span>Open Redports from your Home Screen and turn on notifications there.</span>
			</li>
		</ol>
	{:else if view === 'unsupported'}
		<p class="notify-text">
			This browser can't show notifications. Use Redports on your phone, or in Chrome, Edge, Firefox or Safari on a
			computer.
		</p>
	{:else if view === 'denied'}
		<p class="notify-text">Notifications are blocked for Redports on this device. To turn them back on:</p>
		<ol class="notify-steps">
			{#if isIOS}
				<li><span class="step-num" aria-hidden="true">1</span><span>Open <strong>Settings</strong> → <strong>Notifications</strong>.</span></li>
				<li><span class="step-num" aria-hidden="true">2</span><span>Choose <strong>Redports</strong> and turn on <strong>Allow Notifications</strong>.</span></li>
			{:else if isMac}
				<li>
					<span class="step-num" aria-hidden="true">1</span><span>In Safari: <strong>Settings</strong> → <strong>Websites</strong> →
						<strong>Notifications</strong>, set Redports to <strong>Allow</strong>. In Chrome: click the icon left of the address
						and allow <strong>Notifications</strong>.</span
					>
				</li>
			{:else}
				<li>
					<span class="step-num" aria-hidden="true">1</span><span>Tap the icon left of the address (or open the app's
						<strong>Site settings</strong>) and allow <strong>Notifications</strong>.</span
					>
				</li>
			{/if}
			<li><span class="step-num" aria-hidden="true">{isIOS ? 3 : 2}</span><span>Come back here and reload.</span></li>
		</ol>
	{:else if view === 'on'}
		<p class="notify-text notify-on">
			<span class="on-dot" aria-hidden="true"></span>
			Notifications are on for this device.
		</p>
		{#if !compact}
			<button class="btn btn-secondary notify-btn" type="button" onclick={test} disabled={testing} aria-busy={testing}>
				{testing ? 'Sending…' : 'Send test'}
			</button>
		{/if}
		{#if installState.available}
			<!-- On by now in a browser tab (iPhone can only get here from the installed app). -->
			<p class="notify-text">Install Redports too, so a notification opens straight into the app.</p>
			<div class="notify-install"><InstallAppButton /></div>
		{/if}
	{:else}
		{#if !compact}
			<p class="notify-text">Get your daily update as a notification on this device.</p>
		{/if}
		<button
			class="btn {secondary ? 'btn-secondary' : 'btn-primary'} notify-btn"
			type="button"
			onclick={turnOn}
			disabled={busy}
			aria-busy={busy}
		>
			{busy ? 'Turning on…' : label}
		</button>
	{/if}

	<p class="notify-status" class:is-error={tone === 'error'} class:is-success={tone === 'success'} aria-live="polite">
		{message}
	</p>
</div>

<style>
	.notify {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-3);
	}

	.notify-text {
		margin: 0;
		max-width: 60ch;
		color: var(--color-ink-muted);
		text-wrap: pretty;
	}

	.notify-install {
		width: min(100%, 16rem);
	}

	.notify-muted {
		color: var(--color-ink-faint);
	}

	.notify-on {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		color: var(--color-ink);
		font-weight: 600;
	}

	.on-dot {
		width: 0.5rem;
		height: 0.5rem;
		border-radius: var(--radius-full);
		background: var(--color-success);
		flex: none;
	}

	.notify-btn {
		min-height: 44px;
	}

	.notify-steps {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}

	.notify-steps li {
		display: flex;
		align-items: flex-start;
		gap: var(--space-3);
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}

	.notify-steps strong {
		color: var(--color-ink);
	}

	.step-num {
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

	.share-icon {
		display: inline-block;
		vertical-align: -0.2em;
		color: var(--color-accent);
	}

	.notify-status {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}

	.notify-status:empty {
		display: none;
	}

	.notify-status.is-error {
		color: var(--color-danger);
		font-weight: 600;
	}

	.notify-status.is-success {
		color: var(--color-success);
		font-weight: 600;
	}

	.compact .notify-btn {
		width: 100%;
	}

	@media (min-width: 541px) {
		.compact .notify-btn {
			width: auto;
		}
	}
</style>
