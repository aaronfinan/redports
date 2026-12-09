<script lang="ts">
	import { onMount } from 'svelte';
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import InstallAppButton from '$lib/components/InstallAppButton.svelte';
	import NotificationSetup from '$lib/components/NotificationSetup.svelte';
	import SignOutButton from '$lib/components/SignOutButton.svelte';
	import TehoProductCredit from '$lib/components/TehoProductCredit.svelte';
	import TelegramLinkPanel from '$lib/components/TelegramLinkPanel.svelte';
	import PasskeySettings from '$lib/components/PasskeySettings.svelte';
	import TwoFactorSettings from '$lib/components/TwoFactorSettings.svelte';
	import { storedDeviceId, unsubscribeThisDevice } from '$lib/client/push';
	import { formatAge } from '$lib/live-report';
	import { installState } from '$lib/install.svelte';
	import { formatTipAmount, isTipCurrency } from '@redports/core';
	import { useTipJar } from '$lib/tip-jar.svelte';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	let sendingReset = $state(false);
	let showConfirm = $state(false);
	let submittingTelegram = $state(false);

	const tipJar = useTipJar();
	const monthly = $derived(data.tips.activeMonthly);

	function tipLabel(amount: number, currency: string): string {
		const code = currency.toLowerCase();
		return isTipCurrency(code) ? formatTipAmount(amount, code) : `${(amount / 100).toFixed(2)} ${currency.toUpperCase()}`;
	}

	const telegramLinked = $derived(Boolean(data.telegramLinkedAt));

	async function telegramLinkedNow() {
		await invalidateAll();
	}

	// Notifications.
	let thisDeviceId = $state<string | null>(null);
	let setupKey = $state(0);
	let removingId = $state<string | null>(null);
	let deviceMessage = $state('');
	let savingContent = $state(false);
	let contentMessage = $state('');
	let showSold = $state(true);
	let showGross = $state(true);
	let contentForm = $state<HTMLFormElement>();
	let savingEmails = $state(false);
	let emailsMessage = $state('');
	let broadcastEmails = $state(true);
	let emailsForm = $state<HTMLFormElement>();

	$effect.pre(() => {
		showSold = data.notifyShowSold;
		showGross = data.notifyShowGross;
		broadcastEmails = data.broadcastEmails;
	});

	onMount(() => {
		installState.start();
		thisDeviceId = storedDeviceId();
	});

	async function deviceTurnedOn() {
		await invalidateAll();
		thisDeviceId = storedDeviceId();
	}

	function lastSent(value: string | null): string {
		return value ? `Last notification ${formatAge(value)}` : 'No notifications sent yet';
	}

	const twoFactorNotice = $derived(
		form?.twoFactorEnabled
			? 'Two-factor sign-in is on.'
			: form?.twoFactorDisabled
				? 'Two-factor sign-in is off.'
				: form?.factorRemoved === 'totp'
					? 'Authenticator app removed.'
					: undefined
	);

	const passkeyNotice = $derived(
		form?.passkeyAdded ? 'Passkey added.' : form?.passkeyRemoved ? 'Passkey removed.' : undefined
	);

	function formatDate(value: string | null): string {
		if (!value) return '—';
		return new Date(value).toLocaleDateString(undefined, { dateStyle: 'medium' });
	}
</script>

<svelte:head>
	<title>Account - Redports</title>
</svelte:head>

<h1>Account</h1>

<section class="panel section-block">
	<h2>Sign-in</h2>
	<div class="detail-grid sign-in-grid">
		<div>
			<p class="detail-label">Email</p>
			<p class="detail-value">{data.email || '—'}</p>
		</div>
	</div>

	{#if form?.resetEmailSent}
		<div class="callout callout-success" role="status">
			Sent a password reset link to <strong>{form.email}</strong>. Follow the link to choose a new password.
		</div>
	{/if}

	{#if form?.resetError}
		<div class="callout callout-danger" role="alert">{form.resetError}</div>
	{/if}

	{#if data.email}
		<form
			method="POST"
			action="?/resetPassword"
			use:enhance={() => {
				sendingReset = true;
				return async ({ update }) => {
					sendingReset = false;
					await update();
				};
			}}
		>
			<button class="btn btn-secondary" type="submit" disabled={sendingReset}>
				{sendingReset ? 'Sending…' : 'Send password reset email'}
			</button>
		</form>
	{/if}

	<h3 id="passkeys" class="sub-heading two-factor-heading">Passkeys</h3>
	<PasskeySettings
		passkeys={data.passkeys}
		twoFactorOn={data.totpFactors.length > 0}
		error={form?.passkeyError}
		notice={passkeyNotice}
	/>

	<h3 id="two-factor" class="sub-heading two-factor-heading">Two-factor sign-in</h3>
	<TwoFactorSettings
		totpFactors={data.totpFactors}
		backupCodesLeft={data.backupCodesLeft}
		required={data.twoFactorRequired}
		reset={data.twoFactorReset}
		enroll={form?.enroll}
		backupCodes={form?.backupCodes}
		error={form?.twoFactorError ?? form?.backupCodesError}
		notice={twoFactorNotice}
	/>
</section>

<section id="notifications" class="panel section-block notify-section" aria-labelledby="notifications-heading">
	<h2 id="notifications-heading">Notifications</h2>

	<h3 class="sub-heading">This device</h3>
	{#key setupKey}
		<NotificationSetup onchange={deviceTurnedOn} />
	{/key}

	<h3 class="sub-heading">What notifications show</h3>
	<p class="sub-hint">
		Notifications can appear on the lock screen. Hidden figures still reach the app, so history on this device stays complete. This also applies to Telegram messages.
	</p>
	<form
		method="POST"
		action="?/notificationContent"
		bind:this={contentForm}
		class="content-form"
		use:enhance={() => {
			savingContent = true;
			contentMessage = '';
			return async ({ result, update }) => {
				savingContent = false;
				await update({ reset: false });
				contentMessage = result.type === 'success' ? 'Saved.' : "Couldn't save. Try again.";
			};
		}}
	>
		<label class="toggle-row">
			<span class="toggle-copy">
				<span class="toggle-title">Tickets sold</span>
				<span class="toggle-sub">For example “1,284 sold”</span>
			</span>
			<input
				class="toggle"
				type="checkbox"
				role="switch"
				name="showSold"
				bind:checked={showSold}
				disabled={savingContent}
				onchange={() => contentForm?.requestSubmit()}
			/>
		</label>
		<label class="toggle-row">
			<span class="toggle-copy">
				<span class="toggle-title">Gross amount</span>
				<span class="toggle-sub">For example “£18,420.50 gross”</span>
			</span>
			<input
				class="toggle"
				type="checkbox"
				role="switch"
				name="showGross"
				bind:checked={showGross}
				disabled={savingContent}
				onchange={() => contentForm?.requestSubmit()}
			/>
		</label>
		<noscript><button class="btn btn-secondary btn-sm" type="submit">Save</button></noscript>
		<p class="inline-status" class:is-error={Boolean(form?.contentError)} aria-live="polite">
			{savingContent ? 'Saving…' : (form?.contentError ?? contentMessage)}
		</p>
		{#if !showSold && !showGross}
			<p class="sub-hint">Notifications will say “Your daily update for &lt;report&gt; is ready” with no figures.</p>
		{/if}
	</form>

	<h3 class="sub-heading">Devices</h3>
	{#if data.devices.length === 0}
		<p class="sub-hint">
			No devices yet. Turn on notifications above on each phone or computer that should get daily updates.
		</p>
	{:else}
		<ul class="device-list" role="list">
			{#each data.devices as device (device.id)}
				{@const isThis = device.id === thisDeviceId}
				<li class="device-row">
					<div class="device-copy">
						<p class="device-name">
							{device.device_label ?? 'Device'}
							{#if isThis}<span class="badge badge-neutral">This device</span>{/if}
						</p>
						<p class="device-meta">Added {formatDate(device.created_at)} · {lastSent(device.last_success_at)}</p>
					</div>
					<form
						method="POST"
						action="?/removeDevice"
						use:enhance={async ({ cancel }) => {
							removingId = device.id;
							deviceMessage = '';
							if (isThis) {
								// Also unsubscribe the browser, so this device stops for good.
								cancel();
								await unsubscribeThisDevice();
								thisDeviceId = null;
								removingId = null;
								setupKey += 1;
								deviceMessage = 'This device won’t get notifications any more.';
								await invalidateAll();
								return;
							}
							return async ({ result, update }) => {
								removingId = null;
								await update();
								deviceMessage = result.type === 'success' ? 'Device removed.' : "Couldn't remove that device. Try again.";
							};
						}}
					>
						<input type="hidden" name="id" value={device.id} />
						<button
							class="btn btn-ghost btn-sm device-remove"
							type="submit"
							disabled={removingId === device.id}
							aria-label={`Remove ${device.device_label ?? 'device'}${isThis ? ' (this device)' : ''}`}
						>
							{removingId === device.id ? 'Removing…' : 'Remove'}
						</button>
					</form>
				</li>
			{/each}
		</ul>
		<p class="sub-hint">
			“Last notification” means the push service accepted it. A device stops getting notifications on log out, and all devices stop when the password changes; open Redports on them to turn notifications back on.
		</p>
	{/if}
	<p class="inline-status" class:is-error={Boolean(form?.deviceError)} aria-live="polite">
		{form?.deviceError ?? deviceMessage}
	</p>

	<h3 class="sub-heading" id="feature-emails">Email</h3>
	<form
		method="POST"
		action="?/broadcastEmails"
		bind:this={emailsForm}
		class="content-form"
		use:enhance={() => {
			savingEmails = true;
			emailsMessage = '';
			return async ({ result, update }) => {
				savingEmails = false;
				await update({ reset: false });
				emailsMessage = result.type === 'success' ? 'Saved.' : "Couldn't save. Try again.";
			};
		}}
	>
		<label class="toggle-row">
			<span class="toggle-copy">
				<span class="toggle-title">Feature news</span>
				<span class="toggle-sub">Occasional emails about new features. Service notices, such as outages, and sign-in emails always arrive.</span>
			</span>
			<input
				class="toggle"
				type="checkbox"
				role="switch"
				name="broadcastEmails"
				bind:checked={broadcastEmails}
				disabled={savingEmails}
				onchange={() => emailsForm?.requestSubmit()}
			/>
		</label>
		<noscript><button class="btn btn-secondary btn-sm" type="submit">Save</button></noscript>
		<p class="inline-status" class:is-error={Boolean(form?.emailsError)} aria-live="polite">
			{savingEmails ? 'Saving…' : (form?.emailsError ?? emailsMessage)}
		</p>
	</form>
</section>

<section id="telegram" class="panel section-block telegram-section" aria-labelledby="telegram-heading">
	<h2 id="telegram-heading">Telegram</h2>

	{#if form?.telegramError}
		<div class="callout callout-danger" role="alert">{form.telegramError}</div>
	{/if}

	{#if telegramLinked}
		{#if showConfirm}
			<p class="sub-hint">
				Updates will stop going to
				{data.telegramUsername ? `@${data.telegramUsername}` : 'this Telegram account'}. Reports keep their Telegram
				setting, so connecting again (with any Telegram account) picks up where it left off.
			</p>
			<div class="confirm-actions">
				<form
					method="POST"
					action="?/disconnectTelegram"
					use:enhance={() => {
						submittingTelegram = true;
						return async ({ update }) => {
							submittingTelegram = false;
							showConfirm = false;
							await update();
						};
					}}
				>
					<button class="btn btn-danger" type="submit" disabled={submittingTelegram}>
						{submittingTelegram ? 'Disconnecting…' : 'Disconnect Telegram'}
					</button>
				</form>
				<button class="btn btn-secondary" type="button" disabled={submittingTelegram} onclick={() => (showConfirm = false)}>
					Cancel
				</button>
			</div>
		{:else}
			<p class="telegram-state">
				<span class="on-dot" aria-hidden="true"></span>
				Connected{data.telegramUsername ? ` as @${data.telegramUsername}` : ''}
			</p>
			<p class="sub-hint">
				{#if data.telegramReportCount > 0}
					{data.telegramReportCount} report{data.telegramReportCount === 1 ? '' : 's'} send{data.telegramReportCount === 1
						? 's'
						: ''} updates here, and the bot can send them on request any time.
				{:else}
					No reports use Telegram yet. Turn it on in a report's Updates settings.
				{/if}
			</p>
			<button class="btn btn-secondary" type="button" onclick={() => (showConfirm = true)}>
				Disconnect or change account
			</button>
		{/if}
	{:else}
		{#if form?.telegramDisconnected}
			<div class="callout callout-success" role="status">Telegram is disconnected.</div>
		{/if}
		{#if data.telegramReportCount > 0}
			<p class="callout callout-warning" role="status">
				Telegram not connected. {data.telegramReportCount} report{data.telegramReportCount === 1 ? ' is' : 's are'} set
				to send updates there.
			</p>
		{/if}
		<p class="sub-hint">
			Optional. Telegram bot chats aren't end-to-end encrypted, so Telegram can read them, and they stay in the chat history until deleted. Redports doesn't keep a copy.
		</p>
		<TelegramLinkPanel onlinked={telegramLinkedNow} />
	{/if}
</section>

{#if data.tipsEnabled}
<section id="tip-jar" class="panel section-block tip-section" aria-labelledby="tip-jar-heading">
	<h2 id="tip-jar-heading">Tip jar</h2>

	{#if monthly}
		<p class="tip-lead">
			Monthly tip: <strong>{tipLabel(monthly.amount, monthly.currency)}</strong>. Thank you!
		</p>
		{#if monthly.status === 'past_due'}
			<div class="callout callout-warning" role="status">
				<p>The last monthly tip didn't go through. Update the card from Manage.</p>
			</div>
		{:else if monthly.cancel_at_period_end}
			<p class="tip-meta">Ends on {formatDate(monthly.current_period_end)}. No more tips after that.</p>
		{:else if monthly.current_period_end}
			<p class="tip-meta">Next tip on {formatDate(monthly.current_period_end)}.</p>
		{/if}
		<div class="tip-actions">
			<a href="/api/billing-portal" class="btn btn-secondary" data-sveltekit-reload>Manage</a>
			<button class="btn btn-ghost" type="button" onclick={() => tipJar?.open()}>Leave a one-off tip</button>
		</div>
		<p class="tip-hint">Manage opens Stripe, to change the card or cancel.</p>
	{:else}
		<p class="tip-lead">
			Redports is free. If it saves you time, a tip helps keep it running.
		</p>
		<div class="tip-actions">
			{#if tipJar}
				<button class="btn btn-primary" type="button" onclick={() => tipJar.open()}>Leave a tip</button>
			{/if}
		</div>
	{/if}

	{#if data.tips.history.length > 0}
		<h3 class="tip-history-heading">Tip history</h3>
		<ul class="tip-history" role="list">
			{#each data.tips.history as tip (tip.id)}
				<li>
					<span class="tip-history-date">{formatDate(tip.paid_at)}</span>
					<span class="tip-history-kind">{tip.kind === 'monthly' ? 'Monthly' : 'One-off'}</span>
					<span class="tip-history-amount">{tipLabel(tip.amount, tip.currency)}</span>
				</li>
			{/each}
		</ul>
		<p class="tip-hint">Stripe emails a receipt for every tip.</p>
	{/if}
</section>
{/if}

<section class="panel section-block" aria-labelledby="app-heading">
	<h2 id="app-heading">This app</h2>
	<p class="usage-line">
		<span class="usage-count">{data.usage.reportCount} of {data.usage.maxReports}</span> reports used
		{#if data.usage.pausedReportCount > 0}
			<span class="usage-paused">({data.usage.pausedReportCount} paused)</span>
		{/if}
	</p>
	{#if installState.available}
		<p class="sub-hint">Install Redports to open it from the home screen and keep history on this device.</p>
		<div class="app-install"><InstallAppButton /></div>
	{:else if installState.standalone}
		<p class="sub-hint">Using the installed app.</p>
	{/if}
	{#if data.isAdmin}
		<nav class="admin-links" aria-label="Admin">
			<a class="btn btn-secondary" href="/dashboard/admin">Admin: users</a>
			<a class="btn btn-secondary" href="/dashboard/admin/tips">Admin: tips</a>
			<a class="btn btn-secondary" href="/dashboard/admin/broadcasts">Admin: broadcasts</a>
		</nav>
	{/if}
</section>

<section class="panel section-block">
	<h2>About Redports</h2>
	<p class="about-privacy">
		Redports doesn't store sales figures.
		<a href="/privacy">Read what is kept and how to remove it</a>
	</p>
	<TehoProductCredit variant="billing" />
</section>

<section class="logout-block" aria-label="Log out">
	<SignOutButton userId={data.userId} class="btn btn-secondary btn-block logout-btn" />
	<SignOutButton userId={data.userId} scope="global" class="btn btn-ghost btn-block logout-btn" />
	<p class="logout-hint">“Log out on all devices” signs out every phone and computer using this account.</p>
</section>

<style>
	h1 {
		font-size: var(--text-2xl);
		margin-bottom: var(--space-8);
	}

	.section-block {
		margin-bottom: var(--space-8);
	}

	.section-block h2 {
		font-size: var(--text-lg);
		margin-bottom: var(--space-5);
	}

	.detail-grid {
		display: grid;
		grid-template-columns: repeat(4, 1fr);
		gap: var(--space-6);
		margin-bottom: var(--space-6);
	}

	@media (max-width: 700px) {
		.detail-grid {
			grid-template-columns: repeat(2, 1fr);
		}
	}

	.sign-in-grid {
		grid-template-columns: 1fr;
		margin-bottom: var(--space-5);
	}

	.detail-label {
		font-size: var(--text-xs);
		color: var(--color-ink-faint);
		margin: 0 0 var(--space-1);
	}

	.detail-value {
		font-size: var(--text-md);
		font-weight: 600;
		margin: 0;
	}

	.callout p {
		margin: 0 0 var(--space-3);
	}

	.about-privacy {
		margin: 0 0 var(--space-5);
		color: var(--color-ink-muted);
	}

	.about-privacy a {
		display: block;
		padding-block: var(--space-2);
		color: var(--color-accent);
		font-weight: 600;
	}

	.tip-section {
		scroll-margin-top: var(--space-8);
	}

	.usage-line {
		margin: 0 0 var(--space-4);
		color: var(--color-ink-muted);
	}

	.usage-count {
		font-weight: 650;
		color: var(--color-ink);
		font-variant-numeric: tabular-nums;
	}

	.app-install {
		max-width: 16rem;
		margin-top: var(--space-3);
	}

	.admin-links {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
		margin-top: var(--space-5);
		padding-top: var(--space-5);
		border-top: 1px solid var(--color-border);
	}

	.logout-block {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		max-width: 24rem;
		margin: 0 auto var(--space-8);
	}

	.logout-block :global(.logout-btn) {
		min-height: 48px;
	}

	.logout-hint {
		margin: var(--space-1) 0 0;
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
		text-align: center;
	}

	.tip-lead {
		margin: 0 0 var(--space-4);
		max-width: 52ch;
		color: var(--color-ink-muted);
	}

	.tip-lead strong {
		color: var(--color-ink);
	}

	.tip-meta,
	.tip-hint {
		margin: 0 0 var(--space-4);
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}

	.tip-hint {
		margin: var(--space-3) 0 0;
		color: var(--color-ink-faint);
	}

	.tip-actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-3);
	}

	.tip-actions .btn {
		min-height: 44px;
	}

	.tip-history-heading {
		margin: var(--space-6) 0 var(--space-2);
		font-size: var(--text-base);
	}

	.tip-history {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.tip-history li {
		display: grid;
		grid-template-columns: 1fr auto auto;
		gap: var(--space-4);
		align-items: baseline;
		padding: var(--space-3) 0;
		border-bottom: 1px solid var(--color-border);
		font-size: var(--text-sm);
	}

	.tip-history-date {
		color: var(--color-ink-muted);
	}

	.tip-history-kind {
		color: var(--color-ink-faint);
	}

	.tip-history-amount {
		font-weight: 650;
		font-variant-numeric: tabular-nums;
		text-align: right;
		min-width: 5ch;
	}


	.telegram-section {
		scroll-margin-top: var(--space-8);
	}

	.telegram-state {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		margin: 0 0 var(--space-2);
		font-weight: 600;
	}

	.on-dot {
		width: 0.5rem;
		height: 0.5rem;
		flex: none;
		border-radius: var(--radius-full);
		background: var(--color-success);
	}

	.confirm-actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-3);
	}






















	.notify-section {
		scroll-margin-top: var(--space-8);
	}

	.sub-heading {
		font-size: var(--text-base);
		margin: var(--space-6) 0 var(--space-3);
	}

	.two-factor-heading {
		scroll-margin-top: var(--space-8);
		padding-top: var(--space-5);
		border-top: 1px solid var(--color-border);
	}

	.notify-section h2 + .sub-heading {
		margin-top: 0;
	}

	.sub-hint {
		margin: 0 0 var(--space-3);
		max-width: 62ch;
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
		text-wrap: pretty;
	}

	.content-form {
		display: flex;
		flex-direction: column;
		max-width: 32rem;
	}











	.inline-status {
		margin: var(--space-2) 0 0;
		min-height: 1.25rem;
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}

	.inline-status.is-error {
		color: var(--color-danger);
		font-weight: 600;
	}

	.device-list {
		list-style: none;
		margin: 0 0 var(--space-3);
		padding: 0;
		border-top: 1px solid var(--color-border);
	}

	.device-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		padding: var(--space-3) 0;
		border-bottom: 1px solid var(--color-border);
	}

	.device-copy {
		min-width: 0;
	}

	.device-name {
		margin: 0;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
		font-weight: 600;
	}

	.device-meta {
		margin: 2px 0 0;
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
	}

	.device-row form {
		margin: 0;
		flex: none;
	}

	.device-remove {
		min-height: 44px;
		min-width: 44px;
	}

</style>
