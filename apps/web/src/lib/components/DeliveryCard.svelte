<script lang="ts" module>
	export interface DeliveryReport {
		id: string;
		is_active: boolean | null;
		push_enabled: boolean;
		telegram_enabled: boolean;
		daily_updates: boolean;
		daily_update_time: string;
		daily_update_timezone: string;
		daily_update_mode: string;
	}
</script>

<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { enhance } from '$app/forms';
	import { goto, invalidateAll } from '$app/navigation';
	import { PUBLIC_VAPID_PUBLIC_KEY } from '$env/static/public';
	import {
		formatDailyUpdateClock,
		formatTimeZoneAbbreviation,
		toTimeInputValue
	} from '@redports/core';
	import DailyUpdateScheduleFields from '$lib/components/DailyUpdateScheduleFields.svelte';
	import NotificationSetup from '$lib/components/NotificationSetup.svelte';
	import TelegramLinkPanel from '$lib/components/TelegramLinkPanel.svelte';
	import { requestPersistentStorage } from '$lib/client/history';
	import { currentPermission, enableNotifications, getSubscription, pushSupport } from '$lib/client/push';
	import { afterReportSetup } from '$lib/tip-prompt';

	/**
	 * Where a report's updates go and when. The same card is step 2
	 * of report setup (`setup`: expanded, with a "Finish setup" button) and a
	 * collapsed section on the report page afterwards.
	 */
	let {
		report,
		setup = false,
		telegramLinked,
		telegramUsername = null,
		pushDeviceCount,
		error = ''
	}: {
		report: DeliveryReport;
		setup?: boolean;
		telegramLinked: boolean;
		telegramUsername?: string | null;
		pushDeviceCount: number;
		/** The save action's error, if any. */
		error?: string;
	} = $props();

	const paused = $derived(report.is_active === false);

	// Form state, reset from the server after each save.
	let pushOn = $state(untrack(() => report.push_enabled));
	let telegramOn = $state(untrack(() => report.telegram_enabled));
	// In setup, a daily update is on as soon as a channel is.
	let dailyOn = $state(untrack(() => report.daily_updates || setup));
	let mode = $state(untrack(() => (report.daily_update_mode === 'on_change' ? 'on_change' : 'every_day')));

	// Unsaved edits: the Save bar sticks to the screen only while there are some.
	let dirty = $state(false);

	$effect.pre(() => {
		pushOn = report.push_enabled;
		telegramOn = report.telegram_enabled;
		dailyOn = report.daily_updates || untrack(() => setup && !report.push_enabled && !report.telegram_enabled);
		mode = report.daily_update_mode === 'on_change' ? 'on_change' : 'every_day';
		dirty = false;
	});

	const hasChannel = $derived(pushOn || telegramOn);

	let saving = $state(false);
	let message = $state('');
	let tone = $state<'success' | 'error' | 'info'>('info');
	let finishing = $state(false);
	let thisDeviceOn = $state(false);
	let onPhone = $state(false);
	let open = $state(untrack(() => setup));

	// Saved state that still needs a step from the user.
	const pushPending = $derived(!paused && report.push_enabled && pushDeviceCount === 0);
	const telegramPending = $derived(!paused && report.telegram_enabled && !telegramLinked);
	const pending = $derived(pushPending || telegramPending);

	// Telegram switched on here but not saved or linked yet: say what comes next.
	const telegramNext = $derived(!paused && telegramOn && !report.telegram_enabled && !telegramLinked);

	const channelsLabel = $derived.by(() => {
		const parts: string[] = [];
		if (report.push_enabled) parts.push('App');
		if (report.telegram_enabled) parts.push('Telegram');
		return parts.length ? parts.join(' + ') : 'Dashboard only';
	});

	const scheduleLabel = $derived(
		report.daily_updates
			? `Daily ${formatDailyUpdateClock(report.daily_update_time)} ${formatTimeZoneAbbreviation(report.daily_update_timezone)}`
			: ''
	);

	onMount(() => {
		onPhone = window.matchMedia?.('(pointer: coarse)').matches ?? false;
		void (async () => {
			thisDeviceOn = currentPermission() === 'granted' && (await getSubscription()) !== null;
		})();
		// Collapsed by default ("Needs setup" says when to look); a link to
		// #delivery (the reports list's Updates row) opens it.
		const openFromHash = () => {
			if (location.hash === '#delivery') open = true;
		};
		openFromHash();
		window.addEventListener('hashchange', openFromHash);
		return () => window.removeEventListener('hashchange', openFromHash);
	});

	async function channelReady(channel: 'push' | 'telegram') {
		try {
			await fetch(`/api/reports/${encodeURIComponent(report.id)}/channel-ready`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				credentials: 'same-origin',
				body: JSON.stringify({ channel })
			});
		} catch {
			// The "connected" message is a nicety; the setting is saved either way.
		}
		await invalidateAll();
	}

	async function deviceTurnedOn() {
		thisDeviceOn = true;
		await channelReady('push');
	}

	function finishSetup() {
		void goto(afterReportSetup(`/dashboard/reports/${encodeURIComponent(report.id)}`), {
			replaceState: true,
			invalidateAll: true
		});
	}
</script>

{#snippet body()}
	<form
		method="POST"
		action="?/saveDelivery"
		class="delivery-form"
		aria-busy={saving}
		oninput={() => (dirty = true)}
		onchange={() => (dirty = true)}
		use:enhance={async () => {
			saving = true;
			message = '';
			// The Save tap is the permission gesture iOS needs, so
			// asking is the first thing it does. A refusal still saves: the
			// card then says no device is set up yet.
			const askNow =
				pushOn &&
				(setup || !report.push_enabled) &&
				!thisDeviceOn &&
				pushSupport() === 'supported' &&
				currentPermission() !== 'denied';
			if (askNow) {
				const result = await enableNotifications(PUBLIC_VAPID_PUBLIC_KEY);
				if (result.ok) {
					thisDeviceOn = true;
					void requestPersistentStorage();
				}
			}
			return async ({ result, update }) => {
				saving = false;
				if (result.type === 'error') {
					// A server error: stay here with the choices as they are.
					tone = 'error';
					message = "Couldn't save just now. Check your connection and try again.";
					return;
				}
				await update({ reset: false });
				if (result.type === 'success') {
					dirty = false;
					const saved = (result.data as { delivery?: { pushDeviceCount: number; telegramLinked: boolean } } | undefined)
						?.delivery;
					const stillPending =
						(pushOn && (saved?.pushDeviceCount ?? 0) === 0) || (telegramOn && !(saved?.telegramLinked ?? false));
					if (setup) {
						if (stillPending) {
							finishing = true;
							tone = 'info';
							message = 'Saved. One more step below, or finish now and do it later.';
						} else {
							finishSetup();
						}
						return;
					}
					tone = 'success';
					message = 'Saved.';
				} else {
					tone = 'error';
					message = result.type === 'failure' ? '' : "Couldn't save. Try again.";
				}
			};
		}}
	>
		{#if error}
			<div class="callout callout-danger" role="alert">{error}</div>
		{/if}

		<!-- Not a disabled fieldset: the setup panels below must stay usable. -->
		<fieldset class="group">
			<legend class="group-title">Send updates to</legend>

			<label class="toggle-row channel">
				<span class="toggle-copy">
					<span class="toggle-title">
						App notifications <span class="badge badge-neutral">Recommended</span>
					</span>
					<span class="toggle-sub">Private: encrypted to your devices. Redports doesn't keep a copy.</span>
				</span>
				<input class="toggle" type="checkbox" role="switch" name="pushEnabled" bind:checked={pushOn} disabled={paused || saving || finishing} />
			</label>
			{#if report.push_enabled && !paused}
				<div class="channel-status">
					{#if pushDeviceCount === 0}
						<p class="status-line is-warning">
							<span class="status-dot" aria-hidden="true"></span>Not set up on any device yet
						</p>
						<NotificationSetup compact secondary onchange={deviceTurnedOn} />
					{:else}
						<p class="status-line is-ok">
							<span class="status-dot" aria-hidden="true"></span>
							On {pushDeviceCount} device{pushDeviceCount === 1 ? '' : 's'}{thisDeviceOn
								? ', including this one'
								: ` · not this ${onPhone ? 'phone' : 'device'}`}
						</p>
						{#if !thisDeviceOn}
							<NotificationSetup compact secondary label="Also turn on here" onchange={deviceTurnedOn} />
						{/if}
					{/if}
				</div>
			{/if}

			<label class="toggle-row channel">
				<span class="toggle-copy">
					<span class="toggle-title">Telegram</span>
					<span class="toggle-sub">
						Updates are sent through Telegram. Telegram bot chats aren't end-to-end encrypted, so Telegram can read
						them, and they stay in your chat history until you delete them. Redports doesn't keep a copy.
					</span>
				</span>
				<input class="toggle" type="checkbox" role="switch" name="telegramEnabled" bind:checked={telegramOn} disabled={paused || saving || finishing} />
			</label>
			{#if report.telegram_enabled && !paused}
				<div class="channel-status">
					{#if telegramLinked}
						<p class="status-line is-ok">
							<span class="status-dot" aria-hidden="true"></span>
							Sending to {telegramUsername ? `@${telegramUsername}` : 'your Telegram'}
						</p>
					{:else}
						<p class="status-line is-warning">
							<span class="status-dot" aria-hidden="true"></span>
							{setup ? 'Telegram: waiting for link' : 'Telegram not connected'}
						</p>
						<TelegramLinkPanel autoStart={setup} secondary onlinked={() => channelReady('telegram')} />
					{/if}
				</div>
			{:else if telegramNext}
				<p class="next-hint">
					Next: connect Telegram (takes 30 seconds). {setup ? 'Finish setup' : 'Save'} and we'll show you how.
				</p>
			{/if}
		</fieldset>

		<fieldset class="group" disabled={paused || saving || finishing || !hasChannel}>
			<legend class="group-title">Daily update</legend>
			{#if !hasChannel}
				<p class="group-hint">
					Choose app notifications or Telegram to get a daily update. You can still see live figures in the dashboard
					any time.
				</p>
			{/if}

			<!-- Hidden (and not sent) until a channel is on, so it never looks on while it can't be. -->
			<div class="daily" hidden={!hasChannel}>
			<label class="toggle-row">
				<span class="toggle-copy">
					<span class="toggle-title">Send a daily update</span>
					<span class="toggle-sub">Once a day at the time below.</span>
				</span>
				<input class="toggle" type="checkbox" role="switch" name="dailyUpdates" bind:checked={dailyOn} />
			</label>

			<div class="schedule" class:is-off={!dailyOn || !hasChannel}>
				{#key `${report.id}:${report.daily_update_time}:${report.daily_update_timezone}`}
					<DailyUpdateScheduleFields
						time={toTimeInputValue(report.daily_update_time)}
						timezone={report.daily_update_timezone}
					/>
				{/key}

				<div class="modes" role="radiogroup" aria-labelledby="delivery-mode-label">
					<p class="field-label" id="delivery-mode-label">When to send</p>
					<label class="mode">
						<input type="radio" name="dailyUpdateMode" value="every_day" bind:group={mode} />
						<span class="mode-copy">
							<span class="mode-title">Every day</span>
							<span class="mode-sub">Nothing about your sales is stored.</span>
						</span>
					</label>
					<label class="mode">
						<input type="radio" name="dailyUpdateMode" value="on_change" bind:group={mode} />
						<span class="mode-copy">
							<span class="mode-title">Only when sales change</span>
							<span class="mode-sub">
								Redports keeps a scrambled fingerprint of your last update: a one-way code that can only tell whether
								your next update matches it. It can't be turned back into your figures.
							</span>
						</span>
					</label>
				</div>
			</div>
			</div>
		</fieldset>

		<div class="save-bar" class:is-setup={setup} class:is-sticky={setup || dirty}>
			{#if finishing}
				<button class="btn btn-primary btn-block save-btn" type="button" onclick={finishSetup}>Finish setup</button>
			{:else}
				<button class="btn btn-primary save-btn" class:btn-block={setup} type="submit" disabled={paused || saving}>
					{#if saving}Saving…{:else if setup}Finish setup{:else}Save{/if}
				</button>
			{/if}
			<p
				class="save-status"
				class:is-error={tone === 'error'}
				class:is-success={tone === 'success'}
				aria-live="polite"
			>
				{message}
			</p>
		</div>
	</form>
{/snippet}

{#if setup}
	<section id="delivery" class="panel delivery delivery-setup" aria-labelledby="delivery-heading">
		<p class="step-label">Step 2 of 2</p>
		<h2 id="delivery-heading">How should we send updates?</h2>
		<p class="delivery-lede">
			Your report is connected. Choose where its updates go, or leave both off and check the dashboard when you like.
		</p>
		{@render body()}
	</section>
{:else}
	<details id="delivery" class="panel delivery setting" bind:open>
		<summary>
			<span class="setting-title">Updates</span>
			<span class="setting-value">
				{#if paused}
					Off while paused
				{:else if pending}
					<span class="badge badge-warning">Needs setup</span>
				{:else}
					{channelsLabel}{scheduleLabel ? ` · ${scheduleLabel}` : ''}
				{/if}
			</span>
			<span class="setting-chevron" aria-hidden="true">
				<svg viewBox="0 0 20 20" width="18" height="18"
					><path
						d="M5 7.5 10 12.5 15 7.5"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
					/></svg
				>
			</span>
		</summary>
		<div class="setting-body">
			{@render body()}
		</div>
	</details>
{/if}

<style>
	.delivery {
		margin-bottom: var(--space-6);
		scroll-margin-top: var(--space-8);
	}

	.delivery-setup {
		border-color: var(--color-border-strong);
	}

	.step-label {
		margin: 0 0 var(--space-1);
		font-size: var(--text-sm);
		font-weight: 600;
		color: var(--color-ink-muted);
	}

	.delivery-setup h2 {
		font-size: var(--text-xl);
		text-wrap: balance;
	}

	.delivery-lede {
		margin: var(--space-2) 0 var(--space-5);
		max-width: 60ch;
		color: var(--color-ink-muted);
		font-size: var(--text-sm);
	}

	/* Collapsed card (same pattern as the report page's other settings). */
	.setting {
		padding: 0;
	}

	.setting summary {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-height: 52px;
		padding: var(--space-3) var(--space-4);
		cursor: pointer;
		list-style: none;
		border-radius: var(--radius-lg);
	}

	.setting summary::-webkit-details-marker {
		display: none;
	}

	.setting summary:focus-visible {
		outline: 2px solid var(--color-accent);
		outline-offset: -2px;
	}

	.setting-title {
		font-weight: 600;
		font-size: var(--text-sm);
		margin-right: auto;
	}

	.setting-value {
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
		text-align: right;
		min-width: 0;
	}

	.setting-chevron {
		display: inline-flex;
		color: var(--color-ink-faint);
		transition: transform var(--duration-fast) var(--ease-out-quart);
	}

	.setting[open] .setting-chevron {
		transform: rotate(180deg);
	}

	.setting-body {
		padding: 0 var(--space-4) var(--space-4);
	}

	.delivery-form {
		display: flex;
		flex-direction: column;
		gap: var(--space-5);
		margin: 0;
	}

	.group {
		margin: 0;
		padding: 0;
		border: none;
		min-width: 0;
	}

	.group-title {
		padding: 0;
		margin-bottom: var(--space-1);
		font-size: var(--text-xs);
		font-weight: 600;
		color: var(--color-ink-muted);
	}

	.group-hint {
		margin: var(--space-1) 0 var(--space-2);
		max-width: 60ch;
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}

	.channel .toggle-title {
		display: inline-flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
	}

	.channel .toggle-sub {
		max-width: 52ch;
		text-wrap: pretty;
	}

	.toggle-row {
		align-items: flex-start;
		padding: var(--space-3) 0;
	}

	.toggle-row .toggle {
		margin-top: 2px;
	}

	.group:disabled .toggle-copy,
	.toggle-row:has(.toggle:disabled) .toggle-copy {
		opacity: 0.6;
	}

	.channel-status {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		padding: var(--space-3) 0 var(--space-4);
		border-bottom: 1px solid var(--color-border);
	}

	.status-line {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		margin: 0;
		font-size: var(--text-sm);
		font-weight: 600;
	}

	.status-dot {
		width: 0.5rem;
		height: 0.5rem;
		flex: none;
		border-radius: var(--radius-full);
	}

	.status-line.is-ok .status-dot {
		background: var(--color-success);
	}

	.status-line.is-warning .status-dot {
		background: var(--color-warning);
	}

	.schedule {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		padding-top: var(--space-4);
	}

	.schedule.is-off {
		opacity: 0.6;
	}

	.modes {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.modes .field-label {
		margin: 0;
	}

	.mode {
		display: flex;
		align-items: flex-start;
		gap: var(--space-3);
		min-height: 44px;
		padding: var(--space-3);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md);
		cursor: pointer;
	}

	/* Selected: a 2px oxblood edge on white (errors use a red wash, never this). */
	.mode:has(input:checked) {
		border-color: var(--color-accent);
		box-shadow: inset 0 0 0 1px var(--color-accent);
	}

	.mode:has(input:focus-visible) {
		outline: 2px solid var(--color-accent);
		outline-offset: 2px;
	}

	.mode input {
		flex: none;
		width: 1.125rem;
		height: 1.125rem;
		margin: 2px 0 0;
		accent-color: var(--color-accent);
	}

	.mode-copy {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.mode-title {
		font-weight: 600;
		font-size: var(--text-sm);
	}

	.mode-sub {
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
		text-wrap: pretty;
	}

	.save-bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-3);
	}

	.save-btn {
		min-height: 48px;
		min-width: 8rem;
	}

	.save-status {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}

	.save-status:empty {
		display: none;
	}

	.save-status.is-error {
		color: var(--color-danger);
		font-weight: 600;
	}

	.save-status.is-success {
		color: var(--color-success);
		font-weight: 600;
	}

	.save-bar.is-setup {
		flex-direction: column;
		align-items: stretch;
	}

	.next-hint {
		margin: 0 0 var(--space-3);
		padding: var(--space-3);
		border-radius: var(--radius-md);
		background: var(--color-surface-sunken);
		font-size: var(--text-sm);
		font-weight: 600;
	}

	.daily[hidden] {
		display: none;
	}

	@media (max-width: 540px) {
		.save-bar .save-btn {
			width: 100%;
		}

		/* Keep the primary action in reach above the home bar, while there's something to save. */
		.save-bar.is-sticky {
			position: sticky;
			bottom: var(--sticky-bottom, 0px);
			z-index: 1;
			flex-direction: column;
			align-items: stretch;
			margin: 0 calc(-1 * var(--space-4)) calc(-1 * var(--space-4));
			padding: var(--space-3) var(--space-4) max(var(--space-3), var(--sticky-safe-bottom, env(safe-area-inset-bottom)));
			background: var(--color-surface);
			border-top: 1px solid var(--color-border);
			border-radius: 0 0 var(--radius-lg) var(--radius-lg);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.setting-chevron {
			transition: none;
		}
	}
</style>
