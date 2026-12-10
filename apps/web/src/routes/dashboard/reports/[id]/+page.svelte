<script lang="ts">
	import { onMount } from 'svelte';
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import { formatPerformanceDate } from '@redports/core';
	import DeliveryCard from '$lib/components/DeliveryCard.svelte';
	import InstallAppButton from '$lib/components/InstallAppButton.svelte';
	import Sheet from '$lib/components/Sheet.svelte';
	import TipPrompt from '$lib/components/TipPrompt.svelte';
	import { downloadText } from '$lib/client/download';
	import {
		clearReportHistory,
		getLatestSnapshot,
		getPreviousDayTotal,
		historyAvailable,
		listDailyTotals,
		saveSnapshot,
		type DailyTotal
	} from '$lib/client/history';
	import { fetchAndSave, isFreshEnough } from '$lib/client/live';
	import { breakdownCsv, csvFileName, dailyHistoryCsv } from '$lib/csv';
	import { installState } from '$lib/install.svelte';
	import {
		formatAge,
		formatMoney as formatMoneyIn,
		formatSignedCount,
		formatSessionDate,
		formatSignedMoney,
		localDateIn,
		type LivePerformance,
		type LiveReport
	} from '$lib/live-report';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	let renaming = $state(false);
	let confirmingDelete = $state(false);
	let togglingActive = $state(false);

	let report = $derived(data.report);
	let userId = $derived(page.data.userId as string);
	const isPaused = $derived(report.is_active === false);
	/** Shared with this user by someone else: view only. */
	const sharedBy = $derived(data.sharedBy);
	/** Null for a report shared with this user. */
	const ownReport = $derived(data.sharedBy === null ? data.report : null);
	let sharing = $state(false);
	let leaving = $state(false);
	let confirmingLeave = $state(false);

	// Figures: the device's saved copy first, then live from Red61.
	let local = $state<LiveReport | null>(null);
	let live = $state<LiveReport | null>(null);
	let status = $state<'idle' | 'loading' | 'live' | 'saved' | 'error' | 'waiting'>('idle');
	let errorMessage = $state('');
	let slow = $state(false);
	let localReady = $state(false);
	let now = $state(Date.now());
	let daily = $state<DailyTotal[]>([]);
	let previousDay = $state<DailyTotal | null>(null);
	let rejectedNow = $state(false);
	let retryTimer: ReturnType<typeof setTimeout> | undefined;

	const shown = $derived(live ?? local);
	const credentialsInvalid = $derived(!isPaused && (Boolean(report.credentials_invalid_at) || rejectedNow));
	const currencySymbol = $derived(shown?.currency.symbol ?? report.currency_symbol);
	const currencyCode = $derived(shown?.currency.code ?? report.currency_code);

	// Password re-entry.
	let passwordOpen = $state(false);
	let savingPassword = $state(false);
	let passwordSaved = $state(false);
	/** A server error (not a validation failure): shown in the sheet, which stays open. */
	let passwordServerError = $state('');
	const passwordError = $derived(
		passwordServerError || (form && 'passwordError' in form ? (form.passwordError ?? '') : '')
	);

	// Rename, pause, activate: a server error stays on this page as a callout.
	let actionError = $state('');
	type EnhanceResult = { result: { type: string }; update: (options?: { reset?: boolean }) => Promise<void> };
	async function finishAction({ result, update }: EnhanceResult, onError = "Couldn't save that. Try again.") {
		if (result.type === 'error') {
			actionError = onError;
			return;
		}
		actionError = '';
		await update();
	}

	let groupedEvents = $derived.by(() => {
		const map = new Map<string, LivePerformance[]>();
		for (const row of shown?.performances ?? []) {
			const existing = map.get(row.eventTitle);
			if (existing) existing.push(row);
			else map.set(row.eventTitle, [row]);
		}
		return Array.from(map.entries()).map(([title, rows]) => ({
			title,
			rows,
			sold: rows.reduce((sum, row) => sum + row.soldCount, 0),
			profit: rows.reduce((sum, row) => sum + row.grossProfit, 0)
		}));
	});

	const statusLine = $derived.by(() => {
		if (!shown) return '';
		if (status === 'live') return 'Live · just now';
		return `Saved ${formatAge(shown.fetchedAt, new Date(now))} · this device`;
	});

	const sinceLabel = $derived.by(() => {
		if (!shown || !previousDay) return '';
		const shownDate = localDateIn(report.daily_update_timezone, shown.fetchedAt);
		const dayBefore = new Date(`${shownDate}T00:00:00Z`);
		dayBefore.setUTCDate(dayBefore.getUTCDate() - 1);
		return previousDay.localDate === dayBefore.toISOString().slice(0, 10)
			? 'Since yesterday'
			: `Since ${formatShortDate(previousDay.localDate)}`;
	});

	const recentDays = $derived([...daily].reverse().slice(0, 7));

	function formatCount(value: number): string {
		return value.toLocaleString();
	}

	function formatMoney(amount: number): string {
		return formatMoneyIn(amount, currencySymbol);
	}

	function formatShortDate(localDate: string): string {
		return new Date(`${localDate}T12:00:00Z`).toLocaleDateString(undefined, {
			weekday: 'short',
			day: 'numeric',
			month: 'short',
			timeZone: 'UTC'
		});
	}

	async function reloadHistory() {
		if (!historyAvailable()) return;
		try {
			daily = await listDailyTotals(userId, report.id);
			previousDay = shown
				? await getPreviousDayTotal(
						userId,
						report.id,
						localDateIn(report.daily_update_timezone, shown.fetchedAt)
					)
				: null;
		} catch {
			daily = [];
			previousDay = null;
		}
	}

	async function refresh() {
		if (isPaused || credentialsInvalid || status === 'loading') return;
		clearTimeout(retryTimer);
		status = 'loading';
		errorMessage = '';
		slow = false;
		const timer = setTimeout(() => (slow = true), 400);
		const outcome = await fetchAndSave(userId, report.id, report.daily_update_timezone);
		clearTimeout(timer);
		now = Date.now();

		switch (outcome.kind) {
			case 'ok':
				live = outcome.report;
				status = 'live';
				await reloadHistory();
				return;
			case 'rate_limited':
				// Fetched moments ago (the list, another tab, the bot): the
				// device copy is current. With none, try once more when allowed.
				if (shown) {
					status = isFreshEnough(shown.fetchedAt) ? 'live' : 'saved';
				} else {
					status = 'waiting';
					retryTimer = setTimeout(refresh, (outcome.retryAfter + 1) * 1000);
				}
				return;
			case 'credentials':
				rejectedNow = true;
				status = shown ? 'saved' : 'idle';
				return;
			case 'paused':
				status = 'idle';
				await invalidateAll();
				return;
			case 'signed_out':
				status = 'error';
				errorMessage = "Signed out. Reload the page to sign in again.";
				return;
			case 'offline':
				status = 'error';
				errorMessage = "Offline.";
				return;
			case 'not_found':
				status = 'error';
				errorMessage = 'This report no longer exists.';
				return;
			default:
				status = 'error';
				errorMessage = outcome.message;
		}
	}

	function exportBreakdown() {
		if (!shown) return;
		const date = localDateIn(report.daily_update_timezone, shown.fetchedAt);
		downloadText(csvFileName(report.name, 'breakdown', date), breakdownCsv(shown));
	}

	function exportHistory() {
		if (daily.length === 0) return;
		downloadText(
			csvFileName(report.name, 'daily-history', localDateIn(report.daily_update_timezone)),
			dailyHistoryCsv(daily, currencyCode)
		);
	}

	onMount(() => {
		installState.start();
		const clock = setInterval(() => (now = Date.now()), 30_000);

		(async () => {
			if (historyAvailable() && !isPaused) {
				try {
					local = await getLatestSnapshot(userId, report.id);
					if (local) status = 'saved';
				} catch {
					local = null;
				}
				await reloadHistory();
			}
			localReady = true;
			if (credentialsInvalid && location.hash === '#red61-password') passwordOpen = true;
			await refresh();
		})();

		return () => {
			clearInterval(clock);
			clearTimeout(retryTimer);
		};
	});
</script>

<svelte:head>
	<title>{report.name} - Redports</title>
</svelte:head>

<a href="/dashboard" class="back-link">← Reports</a>

<header class="report-head">
	{#if renaming}
		<form
			method="POST"
			action="?/rename"
			use:enhance={() => async (event) => {
				renaming = false;
				await finishAction(event, "Couldn't rename the report. Try again.");
			}}
			class="rename-form"
		>
			<label class="visually-hidden" for="report-name">Report name</label>
			<!-- svelte-ignore a11y_autofocus -->
			<input class="input" id="report-name" name="name" maxlength="20" value={report.name} autofocus />
			<button class="btn btn-primary btn-sm" type="submit">Save</button>
			<button class="btn btn-ghost btn-sm" type="button" onclick={() => (renaming = false)}>Cancel</button>
		</form>
	{:else}
		<div class="title-row">
			<h1>{report.name}</h1>
			{#if !sharedBy}
				<button class="btn btn-ghost btn-sm" type="button" onclick={() => (renaming = true)}>Rename</button>
			{/if}
		</div>
	{/if}
	<p class="head-meta">
		{report.num_events} event{report.num_events === 1 ? '' : 's'} · {report.num_venues}
		venue{report.num_venues === 1 ? '' : 's'}
	</p>
	{#if sharedBy}
		<p class="head-meta shared-by">Shared by {sharedBy} · View only</p>
	{/if}
</header>

{#if isPaused && sharedBy}
	<div class="callout callout-warning callout-flow" role="status">
		<strong>Paused by the owner.</strong> No figures until it's activated.
	</div>
{:else if isPaused}
	<div class="callout callout-warning callout-flow paused-callout" role="status">
		<p>
			<strong>Paused.</strong> No figures, daily updates or Telegram messages until activated.
		</p>
		<form
			method="POST"
			action="?/activate"
			use:enhance={() => {
				togglingActive = true;
				return async (event) => {
					togglingActive = false;
					await finishAction(event, "Couldn't activate the report. Try again.");
				};
			}}
		>
			<button class="btn btn-primary btn-sm" type="submit" disabled={togglingActive}>
				{togglingActive ? 'Activating…' : 'Activate report'}
			</button>
		</form>
	</div>
{/if}

{#if credentialsInvalid && sharedBy}
	<div class="callout callout-danger callout-flow" role="alert">
		<strong>Red61 rejected the shareable link password.</strong> The owner needs to re-enter it.
	</div>
{:else if credentialsInvalid}
	<div class="callout callout-danger callout-flow paused-callout" role="alert">
		<p>
			<strong>Red61 rejected the shareable link password.</strong> Redports has stopped fetching this report so
			the login doesn't get locked. Re-enter the password to resume.
		</p>
		<button id="red61-password" class="btn btn-primary btn-sm" type="button" onclick={() => (passwordOpen = true)}>
			Re-enter shareable link password
		</button>
	</div>
{/if}

{#if passwordSaved && !credentialsInvalid}
	<div class="callout callout-success callout-flow" role="status">Password saved. Figures are live again.</div>
{/if}

{#if actionError || (form && 'error' in form && form.error)}
	<div class="callout callout-danger callout-flow" role="alert">
		{actionError || (form && 'error' in form ? form.error : '')}
	</div>
{/if}

{#snippet delivery()}
	{#if ownReport}
	<DeliveryCard
		report={ownReport}
		setup={data.setup}
		telegramLinked={Boolean(page.data.telegramLinkedAt)}
		telegramUsername={(page.data.telegramUsername as string | null) ?? null}
		pushDeviceCount={data.pushDeviceCount}
		error={form && 'deliveryError' in form ? (form.deliveryError ?? '') : ''}
	/>
	{/if}
{/snippet}

{#if data.setup && !sharedBy}
	{@render delivery()}
{/if}

{#key data.tipPrompt?.prompt}
	<TipPrompt prompt={data.tipPrompt} />
{/key}

{#if !isPaused}
	<section class="summary panel" aria-label="Totals" aria-busy={status === 'loading'}>
		<dl class="stats">
			<div class="stat">
				<dt>Total sold</dt>
				<dd>
					{#if shown}
						{formatCount(shown.totalSoldCount)}
					{:else if status === 'loading' && slow}
						<span class="skeleton">0,000</span>
					{:else}
						—
					{/if}
				</dd>
			</div>
			<div class="stat">
				<dt>Gross</dt>
				<dd>
					{#if shown}
						{formatMoney(shown.totalGrossProfit)}
					{:else if status === 'loading' && slow}
						<span class="skeleton">£0,000.00</span>
					{:else}
						—
					{/if}
				</dd>
			</div>
		</dl>

		{#if shown && previousDay}
			<p class="since">
				<span class="since-label">{sinceLabel}</span>
				<span class="since-figures">
					<strong>{formatSignedCount(shown.totalSoldCount - previousDay.totalSoldCount)}</strong> sold ·
					<strong>{formatSignedMoney(shown.totalGrossProfit - previousDay.totalGrossProfit, currencySymbol)}</strong>
				</span>
			</p>
		{/if}

		<div class="summary-foot">
			<p class="checked" aria-live="polite">
				{#if status === 'loading'}
					{shown ? `${statusLine} · updating…` : 'Fetching from Red61…'}
				{:else if status === 'waiting'}
					Fetched moments ago. Showing figures in a few seconds…
				{:else if status === 'live'}
					<span class="live-dot" aria-hidden="true"></span>{statusLine}
				{:else if shown}
					{statusLine}
				{:else if credentialsInvalid}
					Not updating
				{/if}
				{#if shown}<span class="currency">· {currencyCode}</span>{/if}
			</p>
			<button
				class="btn btn-secondary btn-sm refresh-btn"
				type="button"
				onclick={refresh}
				disabled={status === 'loading' || status === 'waiting' || credentialsInvalid || !localReady}
			>
				<svg class:spin={status === 'loading'} viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"
					><path
						d="M16 10a6 6 0 1 1-1.76-4.24M16 4v3.5h-3.5"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
					/></svg
				>
				{status === 'loading' ? 'Refreshing…' : 'Refresh'}
			</button>
		</div>

		{#if status === 'error'}
			<!-- Refresh above is the way to try again: no second button. -->
			<p class="live-error" role="alert">
				{errorMessage}
				{#if shown}Showing the figures saved on this device.{/if}
			</p>
		{/if}
	</section>
{/if}

{#if !data.setup && !sharedBy}
	{@render delivery()}
{/if}

{#if !isPaused}
<section class="report-data" aria-labelledby="sessions-heading">
	<h2 id="sessions-heading">Sessions</h2>
	{#if !shown}
		<div class="panel empty-snapshot" aria-busy={status === 'loading'}>
			{#if status === 'loading' && slow}
				<p class="skeleton-line"><span class="skeleton">Loading sessions</span></p>
				<p class="skeleton-line"><span class="skeleton">Loading sessions loading</span></p>
			{:else if status === 'loading' || !localReady}
				<p class="prose">Fetching from Red61…</p>
			{:else if credentialsInvalid && sharedBy}
				<p class="prose">Sessions show here once the owner re-enters the shareable link password.</p>
			{:else if credentialsInvalid}
				<p class="prose">Re-enter the shareable link password above to see this report's sessions.</p>
			{:else if status === 'error' || status === 'waiting'}
				<p class="prose">
					{status === 'waiting'
						? 'Sessions show here in a few seconds.'
						: "Couldn't get sessions from Red61, and none are saved on this device yet. Tap Refresh to try again."}
				</p>
			{:else}
				<p class="prose">No figures on this device yet. Tap Refresh to fetch them from Red61.</p>
			{/if}
		</div>
	{:else if groupedEvents.length === 0}
		<div class="panel empty-snapshot">
			<p class="prose">Red61 has no sessions in this report yet.</p>
		</div>
	{:else}
		{#each groupedEvents as event (event.title)}
			<div class="panel event-panel">
				<div class="event-head">
					<h3>{event.title}</h3>
					{#if groupedEvents.length > 1}
						<p class="event-total">
							<strong>{formatCount(event.sold)}</strong> sold
						</p>
					{/if}
				</div>
				<ul class="session-list" role="list">
					{#each event.rows as row (row.date + row.sessionTitle)}
						<li class="session">
							<div class="session-info">
								<p class="session-date">{formatSessionDate(row.date) ?? formatPerformanceDate(row.date)}</p>
								{#if (row.sessionTitle && row.sessionTitle !== event.title) || row.status}
									<p class="session-sub">
										{#if row.sessionTitle && row.sessionTitle !== event.title}{row.sessionTitle}{/if}
										{#if row.sessionTitle && row.sessionTitle !== event.title && row.status}
											·
										{/if}
										{#if row.status}{row.status}{/if}
									</p>
								{/if}
							</div>
							<div class="session-figures">
								<p class="session-sold">
									<span class="num">{formatCount(row.soldCount)}</span>
									<span class="unit">sold</span>
								</p>
								<p class="session-profit">{formatMoney(row.grossProfit)}</p>
							</div>
						</li>
					{/each}
				</ul>
			</div>
		{/each}
	{/if}
</section>
{/if}


{#if !isPaused}
	<section class="history panel" aria-labelledby="history-heading">
		<h2 id="history-heading">On this device</h2>
		{#if !historyAvailable() && localReady}
			<p class="history-note">This browser can't save history (private browsing may be on).</p>
		{:else if daily.length === 0}
			<p class="history-note">
				History builds up on this device with each visit and each daily update.
			</p>
		{:else}
			<ul class="day-list" role="list">
				{#each recentDays as day (day.localDate)}
					<li class="day">
						<span class="day-date">{formatShortDate(day.localDate)}</span>
						<span class="day-sold">{formatCount(day.totalSoldCount)} sold</span>
						<span class="day-gross">{formatMoney(day.totalGrossProfit)}</span>
					</li>
				{/each}
			</ul>
			<p class="history-note">
				{daily.length} day{daily.length === 1 ? '' : 's'} saved. Redports doesn't keep figures, so this history
				lives only here.
			</p>
		{/if}

		<div class="export-row">
			<button class="btn btn-secondary btn-sm" type="button" onclick={exportBreakdown} disabled={!shown}>
				Export sessions (CSV)
			</button>
			<button class="btn btn-secondary btn-sm" type="button" onclick={exportHistory} disabled={daily.length === 0}>
				Export daily history (CSV)
			</button>
		</div>

		{#if installState.available}
			<div class="install-hint">
				<p>
					<strong>Install Redports to keep history on this device.</strong> Browsers can clear history saved in a
					tab after a few days without a visit.
				</p>
				<InstallAppButton />
			</div>
		{/if}
	</section>
{/if}

{#if sharedBy}
<details class="setting panel manage">
	<summary>
		<span class="setting-title">Manage report</span>
		<span class="setting-value">Leave</span>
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
	<div class="setting-body manage-body">
		<div class="action-row">
			<div>
				<p class="action-label">Leave report</p>
				<p class="action-hint">
					Removes it from this account. Figures saved on this device for it are removed too. {sharedBy} can share it again.
				</p>
			</div>
			{#if confirmingLeave}
				<form
					method="POST"
					action="?/leave"
					use:enhance={() => {
						leaving = true;
						void clearReportHistory(userId, report.id).catch(() => undefined);
						return async (event) => {
							leaving = false;
							await finishAction(event, "Couldn't remove the report. Try again.");
						};
					}}
					class="cluster confirm-delete"
				>
					<button class="btn btn-ghost btn-sm" type="button" onclick={() => (confirmingLeave = false)}>Cancel</button>
					<button class="btn btn-danger btn-sm" type="submit" disabled={leaving}>
						{leaving ? 'Leaving…' : 'Confirm leave'}
					</button>
				</form>
			{:else}
				<button class="btn btn-danger btn-sm" type="button" onclick={() => (confirmingLeave = true)}>Leave</button>
			{/if}
		</div>
	</div>
</details>
{:else}
<details class="setting panel" open={Boolean(form && ('shareError' in form || 'shareMessage' in form))}>
	<summary>
		<span class="setting-title">Share</span>
		<span class="setting-value">
			{data.recipients.length === 0
				? 'Not shared'
				: `${data.recipients.length} ${data.recipients.length === 1 ? 'person' : 'people'}`}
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
		<p class="action-hint share-hint">
			View only. They see the figures, not the shareable link, username or password. Someone without an account is
			emailed an invitation to sign up.
		</p>
		<form
			method="POST"
			action="?/share"
			class="share-form"
			use:enhance={() => {
				sharing = true;
				return async ({ result, update }) => {
					sharing = false;
					if (result.type === 'error') {
						actionError = "Couldn't share the report. Try again.";
						return;
					}
					actionError = '';
					await update({ reset: result.type === 'success' });
				};
			}}
		>
			<label class="visually-hidden" for="share-email">Email address</label>
			<input
				class="input"
				id="share-email"
				name="email"
				type="email"
				autocomplete="off"
				placeholder="Email address"
				required
				maxlength="320"
				value={form && 'shareEmail' in form ? (form.shareEmail ?? '') : ''}
				aria-invalid={form && 'shareError' in form ? 'true' : undefined}
				aria-describedby="share-status"
			/>
			<button class="btn btn-primary btn-sm" type="submit" disabled={sharing}>
				{sharing ? 'Sharing…' : 'Share'}
			</button>
		</form>
		<p id="share-status" class="share-status" aria-live="polite">
			{#if form && 'shareError' in form && form.shareError}
				<span class="field-error">{form.shareError}</span>
			{:else if form && 'shareMessage' in form && form.shareMessage}
				{form.shareMessage}
			{/if}
		</p>

		{#if data.recipients.length > 0}
			<ul class="recipient-list" role="list">
				{#each data.recipients as person (person.email)}
					<li class="recipient">
						<span class="recipient-email">
							{person.email}
							{#if person.pending}<span class="recipient-tag">Invited</span>{/if}
						</span>
						<form
							method="POST"
							action="?/unshare"
							use:enhance={() => async (event) => {
								await finishAction(event, "Couldn't remove them. Try again.");
							}}
						>
							{#if person.user_id}
								<input type="hidden" name="userId" value={person.user_id} />
							{:else}
								<input type="hidden" name="email" value={person.email} />
							{/if}
							<button class="btn btn-ghost btn-sm" type="submit" aria-label="Remove {person.email}">Remove</button>
						</form>
					</li>
				{/each}
			</ul>
		{/if}
	</div>
</details>

<details class="setting panel manage">
	<summary>
		<span class="setting-title">Manage report</span>
		<span class="setting-value">Pause or delete</span>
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
	<div class="setting-body manage-body">
		<div class="action-row">
			<div>
				<p class="action-label">{isPaused ? 'Activate report' : 'Pause report'}</p>
				<p class="action-hint">
					{#if isPaused}
						Fetch figures again. Daily updates stay off until turned on.
					{:else}
						Stop fetching figures and sending daily updates, without deleting it.
					{/if}
				</p>
			</div>
			<form
				method="POST"
				action={isPaused ? '?/activate' : '?/pause'}
				use:enhance={() => {
					togglingActive = true;
					return async (event) => {
						togglingActive = false;
						await finishAction(event, isPaused ? "Couldn't activate the report. Try again." : "Couldn't pause the report. Try again.");
					};
				}}
			>
				<button class="btn btn-secondary btn-sm" type="submit" disabled={togglingActive}>
					{#if isPaused}
						{togglingActive ? 'Activating…' : 'Activate'}
					{:else}
						{togglingActive ? 'Pausing…' : 'Pause'}
					{/if}
				</button>
			</form>
		</div>

		<hr class="divider" />

		<div class="action-row">
			<div>
				<p class="action-label">Delete report</p>
				<p class="action-hint">This can't be undone. Figures saved on this device for it are removed too.</p>
			</div>
			{#if confirmingDelete}
				<form
					method="POST"
					action="?/delete"
					use:enhance={() => {
						void clearReportHistory(userId, report.id).catch(() => undefined);
						return async (event) => {
							await finishAction(event, "Couldn't delete the report. Try again.");
						};
					}}
					class="cluster confirm-delete"
				>
					<button class="btn btn-ghost btn-sm" type="button" onclick={() => (confirmingDelete = false)}>Cancel</button>
					<button class="btn btn-danger btn-sm" type="submit">Confirm delete</button>
				</form>
			{:else}
				<button class="btn btn-danger btn-sm" type="button" onclick={() => (confirmingDelete = true)}>Delete</button>
			{/if}
		</div>
	</div>
</details>
{/if}

{#if ownReport}
<Sheet
	bind:open={passwordOpen}
	title="Re-enter shareable link password"
	description="Checked with Red61 once, then saved encrypted. Use the password for the shareable link username below."
	busy={savingPassword}
>
	<form
		method="POST"
		action="?/reenterPassword"
		class="password-form"
		use:enhance={() => {
			savingPassword = true;
			passwordServerError = '';
			return async ({ result, update }) => {
				savingPassword = false;
				if (result.type === 'error') {
					// Keep the sheet and what was typed; say what to do next.
					passwordServerError = "Couldn't check the password with Red61 just now. Try again in a minute.";
					return;
				}
				if (result.type === 'success' && result.data && 'live' in result.data && result.data.live) {
					const fresh = result.data.live as LiveReport;
					live = fresh;
					status = 'live';
					now = Date.now();
					rejectedNow = false;
					passwordSaved = true;
					passwordOpen = false;
					await saveSnapshot(userId, report.id, fresh, report.daily_update_timezone).catch(() => undefined);
					await reloadHistory();
				}
				await update({ reset: true });
			};
		}}
	>
		<p class="password-user">Shareable link username: <strong>{ownReport.red61_username}</strong></p>
		<div class="field">
			<label class="field-label" for="red61-password-input">Shareable link password</label>
			<input
				class="input"
				id="red61-password-input"
				name="password"
				type="password"
				autocomplete="current-password"
				required
				maxlength="512"
				aria-invalid={passwordError ? 'true' : undefined}
				aria-describedby="red61-password-error"
			/>
			<p class="field-error" id="red61-password-error" aria-live="polite">{passwordError}</p>
		</div>
		<div class="sheet-actions">
			<button class="btn btn-primary btn-block" type="submit" disabled={savingPassword}>
				{savingPassword ? 'Checking with Red61…' : 'Save password'}
			</button>
			<button class="btn btn-ghost btn-block" type="button" onclick={() => (passwordOpen = false)} disabled={savingPassword}>
				Cancel
			</button>
		</div>
	</form>
</Sheet>
{/if}

<style>
	.report-head {
		margin: var(--space-3) 0 var(--space-5);
	}

	.title-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
	}

	h1 {
		font-size: var(--text-2xl);
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.head-meta {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin: var(--space-1) 0 0;
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}

	.rename-form {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}

	.rename-form .input {
		flex: 1;
		min-width: 0;
		max-width: 20rem;
	}

	.paused-callout {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
	}

	.paused-callout p {
		margin: 0;
		flex: 1 1 16rem;
	}

	.paused-callout form {
		margin: 0;
	}

	/* Summary ---------------------------------------------------------- */

	.summary {
		padding: var(--space-4);
		margin-bottom: var(--space-3);
	}

	.stats {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: var(--space-4);
		margin: 0;
	}

	.stat dt {
		font-size: var(--text-xs);
		font-weight: 600;
		color: var(--color-ink-muted);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.stat dd {
		margin: var(--space-1) 0 0;
		font-size: var(--text-2xl);
		font-weight: 650;
		line-height: 1.1;
		letter-spacing: -0.01em;
		font-variant-numeric: tabular-nums;
		overflow-wrap: anywhere;
	}

	.summary-foot {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		margin-top: var(--space-4);
		padding-top: var(--space-3);
		border-top: 1px solid var(--color-border);
	}

	.checked {
		margin: 0;
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
	}

	.currency {
		color: var(--color-ink-faint);
	}

	.refresh-btn {
		min-height: 40px;
	}

	.spin {
		animation: spin 0.9s linear infinite;
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}

	/* Collapsible settings -------------------------------------------- */

	.setting {
		padding: 0;
		margin-bottom: var(--space-6);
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
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}





	/* Sessions -------------------------------------------------------- */

	.report-data {
		margin-bottom: var(--space-6);
	}

	.report-data h2 {
		font-size: var(--text-md);
		margin-bottom: var(--space-3);
	}

	.empty-snapshot {
		color: var(--color-ink-muted);
	}

	.event-panel {
		padding: 0;
		margin-bottom: var(--space-3);
		overflow: hidden;
	}

	.event-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: var(--space-3);
		padding: var(--space-3) var(--space-4);
		background: var(--color-surface-sunken);
		border-bottom: 1px solid var(--color-border);
	}

	.event-head h3 {
		font-size: var(--text-sm);
		font-weight: 650;
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.event-total {
		margin: 0;
		flex: none;
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
	}

	.event-total strong {
		color: var(--color-ink);
		font-variant-numeric: tabular-nums;
	}

	.session-list {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.session {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		padding: var(--space-3) var(--space-4);
		border-bottom: 1px solid var(--color-border);
	}

	.session:last-child {
		border-bottom: none;
	}

	.session-info {
		min-width: 0;
	}

	.session-date {
		margin: 0;
		font-size: var(--text-sm);
		font-weight: 600;
	}

	.session-sub {
		margin: 2px 0 0;
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
		overflow-wrap: anywhere;
	}

	.session-figures {
		flex: none;
		text-align: right;
	}

	.session-sold {
		margin: 0;
		display: flex;
		align-items: baseline;
		justify-content: flex-end;
		gap: var(--space-1);
	}

	.session-sold .num {
		font-size: var(--text-lg);
		font-weight: 650;
		line-height: 1.1;
		font-variant-numeric: tabular-nums;
	}

	.session-sold .unit {
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
	}

	.session-profit {
		margin: 2px 0 0;
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
		font-variant-numeric: tabular-nums;
	}

	/* Manage ---------------------------------------------------------- */

	.shared-by {
		margin-top: 0;
	}

	.share-hint {
		margin: 0;
	}

	.share-form {
		display: flex;
		gap: var(--space-2);
		margin: 0;
	}

	.share-form .input {
		flex: 1;
		min-width: 0;
	}

	.share-status {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}

	.share-status:empty {
		display: none;
	}

	.recipient-list {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.recipient {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		padding: var(--space-2) 0;
		border-bottom: 1px solid var(--color-border);
		font-size: var(--text-sm);
	}

	.recipient:last-child {
		border-bottom: none;
	}

	.recipient-email {
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.recipient-tag {
		margin-left: var(--space-2);
		font-size: var(--text-xs);
		color: var(--color-ink-faint);
	}

	.recipient form {
		margin: 0;
	}

	.manage-body {
		gap: var(--space-4);
	}

	.action-row {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: var(--space-4);
	}

	.action-row > div:first-child {
		flex: 1;
		min-width: 0;
	}

	.action-row form {
		margin: 0;
	}

	.confirm-delete {
		gap: var(--space-2);
		justify-content: flex-end;
	}

	.action-label {
		font-weight: 600;
		font-size: var(--text-sm);
		margin: 0;
	}

	.action-hint {
		font-size: var(--text-xs);
		color: var(--color-ink-faint);
		margin: var(--space-1) 0 0;
	}

	@media (max-width: 420px) {
		.stat dd {
			font-size: var(--text-xl);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.spin {
			animation: none;
		}
	}

	/* Live state, deltas, history --------------------------------------- */

	.since {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: var(--space-1) var(--space-3);
		margin: var(--space-3) 0 0;
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}

	.since-label {
		font-size: var(--text-xs);
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.since-figures strong {
		color: var(--color-ink);
		font-variant-numeric: tabular-nums;
	}

	.live-dot {
		display: inline-block;
		width: 0.5rem;
		height: 0.5rem;
		margin-right: var(--space-2);
		border-radius: var(--radius-full);
		background: var(--color-success);
		vertical-align: 0.05em;
	}

	.live-error {
		margin: var(--space-3) 0 0;
		padding-top: var(--space-3);
		border-top: 1px solid var(--color-border);
		font-size: var(--text-sm);
		font-weight: 600;
		color: var(--color-danger);
	}

	.skeleton-line {
		margin: 0 0 var(--space-2);
	}

	.history {
		padding: var(--space-4);
		margin-bottom: var(--space-6);
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}

	.history h2 {
		font-size: var(--text-md);
	}

	.history-note {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}

	.day-list {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.day {
		display: grid;
		grid-template-columns: 1fr auto auto;
		gap: var(--space-3);
		align-items: baseline;
		padding: var(--space-2) 0;
		border-bottom: 1px solid var(--color-border);
		font-size: var(--text-sm);
	}

	.day:last-child {
		border-bottom: none;
	}

	.day-sold,
	.day-gross {
		text-align: right;
		font-variant-numeric: tabular-nums;
	}

	.day-gross {
		min-width: 7ch;
		color: var(--color-ink-muted);
	}

	.export-row {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}

	.export-row .btn {
		min-height: 44px;
	}

	.install-hint {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		padding: var(--space-3);
		border-radius: var(--radius-md);
		background: var(--color-surface-sunken);
		font-size: var(--text-sm);
	}

	.install-hint p {
		margin: 0;
	}

	.password-form {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		margin: 0;
	}

	.password-user {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
		overflow-wrap: anywhere;
	}

	.password-form .input {
		min-height: 48px;
	}

	.field-error:empty {
		display: none;
	}

	@media (max-width: 540px) {
		.export-row .btn {
			flex: 1 1 100%;
		}
	}
</style>
