<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { formatDailyUpdateClock, formatTimeZoneAbbreviation } from '@redports/core';
	import AddReportButton from '$lib/components/AddReportButton.svelte';
	import InstallAppButton from '$lib/components/InstallAppButton.svelte';
	import PushSetupBanner from '$lib/components/PushSetupBanner.svelte';
	import TipPrompt from '$lib/components/TipPrompt.svelte';
	import { getLatestSnapshots, historyAvailable } from '$lib/client/history';
	import { createLimiter, fetchAndSave, isFreshEnough, LIVE_CONCURRENCY, type LiveOutcome } from '$lib/client/live';
	import { formatAge, formatMoney, type LiveReport } from '$lib/live-report';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	let usage = $derived(page.data.usage);
	let userId = $derived(page.data.userId as string);
	const telegramLinked = $derived(Boolean(page.data.telegramLinkedAt));

	type CardStatus = 'idle' | 'loading' | 'live' | 'saved' | 'error' | 'credentials' | 'paused' | 'waiting';

	interface CardState {
		/** Latest figures: live, or the device's saved copy. */
		figures: LiveReport | null;
		live: boolean;
		status: CardStatus;
		message?: string;
	}

	let cards = $state<Record<string, CardState>>({});
	let localLoaded = $state(false);
	let slow = $state(false);
	let now = $state(Date.now());
	let announcement = $state('');

	/** The user's own reports, then those shared with them. */
	const allReports = $derived([...data.reports, ...data.sharedReports]);

	const run = createLimiter(LIVE_CONCURRENCY);
	const retryTimers = new Map<string, ReturnType<typeof setTimeout>>();

	type ReportRow = PageData['reports'][number];

	function card(id: string): CardState {
		return cards[id] ?? { figures: null, live: false, status: 'idle' };
	}

	function patch(id: string, next: Partial<CardState>) {
		cards[id] = { ...card(id), ...next };
	}

	const fetchable = (report: ReportRow) => report.is_active !== false && !report.credentials_invalid_at;
	const anyLoading = $derived(Object.values(cards).some((state) => state.status === 'loading'));

	function apply(report: ReportRow, outcome: LiveOutcome) {
		const current = card(report.id);
		switch (outcome.kind) {
			case 'ok':
				patch(report.id, { figures: outcome.report, live: true, status: 'live', message: undefined });
				return;
			case 'paused':
				patch(report.id, { figures: null, live: false, status: 'paused' });
				return;
			case 'credentials':
				patch(report.id, { live: false, status: 'credentials' });
				return;
			case 'rate_limited':
				// Fetched moments ago elsewhere: the device copy is current.
				if (current.figures) {
					const fresh = isFreshEnough(current.figures.fetchedAt);
					patch(report.id, { live: fresh, status: fresh ? 'live' : 'saved' });
				} else {
					// Nothing on the device yet (e.g. a report just added): one retry when allowed.
					patch(report.id, { status: 'waiting' });
					clearTimeout(retryTimers.get(report.id));
					retryTimers.set(
						report.id,
						setTimeout(() => refreshOne(report), (outcome.retryAfter + 1) * 1000)
					);
				}
				return;
			case 'signed_out':
				patch(report.id, { status: 'error', message: 'Signed out. Reload to sign in again.' });
				return;
			case 'offline':
				patch(report.id, { status: 'error', message: "Offline." });
				return;
			case 'not_found':
				patch(report.id, { status: 'error', message: 'Report not found.' });
				return;
			default:
				patch(report.id, { status: 'error', message: outcome.message });
		}
	}

	function refreshOne(report: ReportRow): Promise<void> {
		if (!fetchable(report)) return Promise.resolve();
		patch(report.id, { status: 'loading', message: undefined });
		return run(() => fetchAndSave(userId, report.id, report.daily_update_timezone)).then((outcome) =>
			apply(report, outcome)
		);
	}

	async function refreshAll() {
		const targets = allReports.filter(fetchable);
		if (targets.length === 0) return;
		announcement = 'Updating reports…';
		slow = false;
		const timer = setTimeout(() => (slow = true), 400);
		await Promise.all(targets.map(refreshOne));
		clearTimeout(timer);
		now = Date.now();
		const failed = targets.filter((report) => card(report.id).status === 'error').length;
		announcement =
			failed === 0
				? `${targets.length === 1 ? 'Report' : 'All reports'} up to date.`
				: `${failed} of ${targets.length} reports couldn't be updated.`;
	}

	onMount(() => {
		for (const report of allReports) {
			if (report.is_active === false) patch(report.id, { status: 'paused' });
			else if (report.credentials_invalid_at) patch(report.id, { status: 'credentials' });
		}

		const clock = setInterval(() => (now = Date.now()), 30_000);

		(async () => {
			if (historyAvailable()) {
				try {
					const saved = await getLatestSnapshots(
						userId,
						allReports.filter(fetchable).map((report) => report.id)
					);
					for (const [id, snapshot] of saved) patch(id, { figures: snapshot, live: false, status: 'saved' });
				} catch {
					// No saved copies: the live fetch fills the cards.
				}
			}
			localLoaded = true;
			await refreshAll();
		})();

		return () => {
			clearInterval(clock);
			for (const timer of retryTimers.values()) clearTimeout(timer);
		};
	});

	function statusText(state: CardState): string {
		if (state.status === 'live') return 'Live · just now';
		if (state.figures) return `${formatAge(state.figures.fetchedAt, new Date(now))} · this device`;
		return '';
	}
</script>

<svelte:head>
	<title>Reports - Redports</title>
</svelte:head>

<div class="page-head">
	<div>
		<h1>Reports</h1>
		<p class="page-sub">Live figures from Red61 each time Redports opens. Past figures stay on this device.</p>
	</div>
	{#if allReports.length > 0}
	<div class="head-actions">
		{#if allReports.some(fetchable)}
			<button
				class="btn btn-secondary refresh-all"
				type="button"
				onclick={refreshAll}
				disabled={anyLoading || !localLoaded}
			>
				<svg class:spin={anyLoading} viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"
					><path
						d="M16 10a6 6 0 1 1-1.76-4.24M16 4v3.5h-3.5"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
					/></svg
				>
				{anyLoading ? 'Updating…' : 'Refresh'}
			</button>
		{/if}
		<AddReportButton {usage} />
	</div>
	{/if}
</div>

<p class="visually-hidden" aria-live="polite">{announcement}</p>

{#if data.pushReportCount > 0 && data.pushDeviceCount === 0}
	<!-- Its setup steps cover installing on iPhone, so no second banner. -->
	<PushSetupBanner {userId} reportCount={data.pushReportCount} />
{:else}
	<!-- Dashboard home only (dismissible), not on every page. -->
	<InstallAppButton variant="banner" />
{/if}

{#key data.tipPrompt?.prompt}
	<TipPrompt prompt={data.tipPrompt} />
{/key}

{#if usage.pausedReportCount > 0}
	<div class="callout callout-flow" role="status">
		{usage.pausedReportCount} report{usage.pausedReportCount === 1 ? '' : 's'} paused. Paused reports don't fetch
		figures or send updates until activated.
	</div>
{/if}

{#snippet reportCard(report: ReportRow)}
			{@const paused = report.is_active === false}
			{@const state = card(report.id)}
			{@const credentials = !paused && (state.status === 'credentials' || Boolean(report.credentials_invalid_at))}
			<li class="report-card" class:is-paused={paused}>
				<a href={`/dashboard/reports/${report.id}`} class="card-main" aria-label={`View ${report.name} report`}>
					<div class="card-top">
						<span class="report-name">{report.name}</span>
						{#if paused}
							<span class="badge badge-neutral">Paused</span>
						{:else if credentials}
							<span class="badge badge-danger">Password needed</span>
						{/if}
					</div>
					<div class="card-stats">
						{#if paused}
							<p class="sold sold-muted">Paused</p>
						{:else if credentials}
							<p class="sold sold-muted">Not updating</p>
						{:else if state.figures}
							<p class="sold">
								<span class="sold-value">{state.figures.totalSoldCount.toLocaleString()}</span>
								<span class="sold-label">sold</span>
								<span class="gross"
									>{formatMoney(state.figures.totalGrossProfit, state.figures.currency.symbol)}</span
								>
							</p>
						{:else if state.status === 'loading' && slow}
							<p class="sold" aria-label="Loading figures">
								<span class="sold-value skeleton">0000</span>
								<span class="sold-label">sold</span>
							</p>
						{:else}
							<p class="sold">
								<span class="sold-value">—</span>
								<span class="sold-label">sold</span>
							</p>
						{/if}
						<span class="chevron" aria-hidden="true">
							<svg viewBox="0 0 20 20" width="20" height="20"><path d="M7.5 4.5 13 10l-5.5 5.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg>
						</span>
					</div>
					<p class="card-meta">
						{report.num_events} event{report.num_events === 1 ? '' : 's'} · {report.num_venues}
						venue{report.num_venues === 1 ? '' : 's'}
					</p>
				</a>
				{#if !paused}
					<div class="card-status" class:is-error={state.status === 'error' || credentials}>
						{#if credentials}
							{#if report.shared_by}
								<span>Red61 rejected the password. The owner needs to re-enter it.</span>
							{:else}
								<span>Red61 rejected the password.</span>
								<a class="status-action" href={`/dashboard/reports/${report.id}#red61-password`}>Re-enter it</a>
							{/if}
						{:else if state.status === 'error'}
							<span>
								{state.message ?? "Couldn't update."}
								{#if state.figures}Showing figures saved {formatAge(state.figures.fetchedAt, new Date(now))}.{/if}
							</span>
							<button class="status-action" type="button" onclick={() => refreshOne(report)}>Retry</button>
						{:else if state.status === 'loading'}
							<span class="status-live">
								<span class="dot dot-pending" aria-hidden="true"></span>
								{state.figures ? `${statusText(state)} · updating…` : 'Fetching from Red61…'}
							</span>
						{:else if state.status === 'waiting'}
							<span>Fetched moments ago. Showing figures in a few seconds…</span>
						{:else if state.status === 'live'}
							<span class="status-live"><span class="dot dot-live" aria-hidden="true"></span>{statusText(state)}</span>
						{:else if state.figures}
							<span>{statusText(state)}</span>
						{:else}
							<span>&nbsp;</span>
						{/if}
					</div>
				{/if}
				{#if report.shared_by}
					<p class="card-shared">Shared by {report.shared_by} · View only</p>
				{:else if !paused}
					{@const channels = [report.push_enabled ? 'App' : '', report.telegram_enabled ? 'Telegram' : ''].filter(Boolean)}
					{@const telegramMissing = report.telegram_enabled && !telegramLinked}
					<a class="card-foot" href={`/dashboard/reports/${report.id}#delivery`} aria-label={`Updates for ${report.name}`}>
						<svg class="foot-icon" viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"
							><path
								d="M10 3a4.5 4.5 0 0 0-4.5 4.5c0 4-1.5 5.5-1.5 5.5h12s-1.5-1.5-1.5-5.5A4.5 4.5 0 0 0 10 3ZM8.5 16a1.5 1.5 0 0 0 3 0"
								fill="none"
								stroke="currentColor"
								stroke-width="1.6"
								stroke-linecap="round"
								stroke-linejoin="round"
							/></svg
						>
						<span class="foot-text">
							{#if channels.length === 0}
								<span class="foot-title">Dashboard only</span>
								<span class="foot-sub">Set up notifications</span>
							{:else}
								<span class="foot-title">{channels.join(' + ')}</span>
								<span class="foot-sub" class:is-warning={telegramMissing}>
									{#if telegramMissing}
										Telegram not connected
									{:else if report.daily_updates}
										Daily at {formatDailyUpdateClock(report.daily_update_time)}
										{formatTimeZoneAbbreviation(report.daily_update_timezone)}
									{:else}
										No daily update
									{/if}
								</span>
							{/if}
						</span>
						<span class="foot-chevron" aria-hidden="true">
							<svg viewBox="0 0 20 20" width="16" height="16"><path d="M7.5 4.5 13 10l-5.5 5.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg>
						</span>
					</a>
				{/if}
			</li>
{/snippet}

{#if allReports.length === 0}
	<section class="panel empty-state" aria-labelledby="empty-title">
		<h2 id="empty-title">Add your first report</h2>
		<p class="prose">
			Connect a Red61 Full Sales report to see its live sales here, then choose a daily notification, Telegram, or
			both.
		</p>
		<ol class="empty-steps">
			<li>In Red61, make a shareable link for a Full Sales report.</li>
			<li>Paste the link, username and password into Redports.</li>
			<li>Pick a time for the daily update.</li>
		</ol>
		<AddReportButton {usage} label="Add your first report" class="empty-cta" />
		<p class="empty-note">Takes about two minutes. Steps for finding the link are on the next screen.</p>
	</section>
{:else}
	{#if data.reports.length > 0}
		<ul class="report-list" role="list">
			{#each data.reports as report (report.id)}
				{@render reportCard(report)}
			{/each}
		</ul>
	{/if}
	{#if data.sharedReports.length > 0}
		<h2 class="list-heading">Shared with you</h2>
		<ul class="report-list" role="list">
			{#each data.sharedReports as report (report.id)}
				{@render reportCard(report)}
			{/each}
		</ul>
	{/if}
{/if}

<style>
	.empty-state {
		padding: var(--space-6) var(--space-5);
		max-width: 34rem;
	}

	.empty-state h2 {
		font-size: var(--text-lg);
		margin-bottom: var(--space-2);
	}

	.empty-state .prose {
		color: var(--color-ink-muted);
		margin: 0 0 var(--space-5);
	}

	.empty-steps {
		list-style: none;
		counter-reset: step;
		margin: 0 0 var(--space-6);
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}

	.empty-steps li {
		counter-increment: step;
		display: flex;
		align-items: flex-start;
		gap: var(--space-3);
		font-size: var(--text-sm);
	}

	.empty-steps li::before {
		content: counter(step);
		flex: none;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 1.75rem;
		height: 1.75rem;
		border-radius: var(--radius-full);
		background: var(--color-surface-sunken);
		font-size: var(--text-xs);
		font-weight: 700;
	}

	.empty-state :global(.empty-cta) {
		width: 100%;
		min-height: 48px;
	}

	.empty-note {
		margin: var(--space-3) 0 0;
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
		text-align: center;
	}

	.list-heading {
		margin: var(--space-6) 0 var(--space-3);
		font-size: var(--text-md);
	}

	.card-shared {
		margin: auto 0 0;
		padding: var(--space-3) var(--space-4);
		border-top: 1px solid var(--color-border);
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
		overflow-wrap: anywhere;
	}

	.report-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: var(--space-3);
	}

	@media (min-width: 900px) {
		.report-list {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}

	.report-card {
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
		overflow: hidden;
		display: flex;
		flex-direction: column;
	}

	.card-main {
		display: block;
		padding: var(--space-4) var(--space-4) var(--space-3);
		color: inherit;
		text-decoration: none;
		transition: background-color var(--duration-fast) var(--ease-out-quart);
	}

	.card-main:hover {
		background: var(--color-surface-sunken);
	}

	.card-main:focus-visible {
		outline: 2px solid var(--color-accent);
		outline-offset: -2px;
	}

	.card-top {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
	}

	.report-name {
		font-weight: 650;
		font-size: var(--text-md);
		margin-right: auto;
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.card-stats {
		display: flex;
		align-items: center;
		justify-content: space-between;
		margin-top: var(--space-1);
	}

	.sold {
		margin: 0;
		display: flex;
		align-items: baseline;
		gap: var(--space-2);
	}

	.sold-value {
		font-size: var(--text-xl);
		font-weight: 650;
		line-height: 1.1;
		font-variant-numeric: tabular-nums;
		letter-spacing: -0.01em;
	}

	.sold-label {
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
		font-weight: 500;
	}

	.is-paused .sold-value {
		color: var(--color-ink-muted);
	}

	.chevron {
		color: var(--color-ink-faint);
		display: inline-flex;
	}

	.card-main:hover .chevron {
		color: var(--color-accent);
	}

	.card-meta {
		margin: var(--space-1) 0 0;
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}

	.card-foot {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-height: 52px;
		padding: var(--space-2) var(--space-4);
		border-top: 1px solid var(--color-border);
		margin-top: auto;
		color: inherit;
		text-decoration: none;
		transition: background-color var(--duration-fast) var(--ease-out-quart);
	}

	.card-foot:hover {
		background: var(--color-surface-sunken);
	}

	.card-foot:focus-visible {
		outline: 2px solid var(--color-accent);
		outline-offset: -2px;
	}

	.foot-icon {
		flex: none;
		color: var(--color-ink-muted);
	}

	.foot-text {
		display: flex;
		flex-direction: column;
		min-width: 0;
		margin-right: auto;
		line-height: 1.3;
	}

	.foot-title {
		font-size: var(--text-sm);
		font-weight: 600;
	}

	.foot-sub {
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
	}

	.foot-sub.is-warning {
		color: var(--color-ink);
		font-weight: 600;
	}

	.foot-chevron {
		display: inline-flex;
		color: var(--color-ink-faint);
	}













	.head-actions {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		flex: none;
	}

	.refresh-all {
		gap: var(--space-2);
		min-height: 44px;
	}

	@media (max-width: 540px) {
		.head-actions > :global(*) {
			flex: 1;
		}
	}

	.spin {
		animation: spin 0.9s linear infinite;
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}

	.gross {
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
		font-variant-numeric: tabular-nums;
		margin-left: var(--space-1);
	}

	.sold-muted {
		font-size: var(--text-md);
		font-weight: 600;
		color: var(--color-ink-muted);
		min-height: 1.75rem;
		align-items: center;
	}

	.card-status {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		min-height: 44px;
		padding: 0 var(--space-4);
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
	}

	.card-status.is-error {
		color: var(--color-danger);
		font-weight: 600;
	}

	.status-live {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
	}

	.dot {
		width: 0.5rem;
		height: 0.5rem;
		border-radius: var(--radius-full);
		flex: none;
	}

	.dot-live {
		background: var(--color-success);
	}

	.dot-pending {
		background: var(--color-border-strong);
		animation: skeleton-pulse 1.4s ease-in-out infinite;
	}

	.status-action {
		flex: none;
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 0 var(--space-2);
		margin-right: calc(var(--space-2) * -1);
		border: none;
		background: none;
		font: inherit;
		font-size: var(--text-sm);
		font-weight: 600;
		color: var(--color-accent);
		text-decoration: underline;
		text-underline-offset: 0.2em;
		cursor: pointer;
	}

	.status-action:focus-visible {
		outline: 2px solid var(--color-accent);
		outline-offset: 2px;
		border-radius: var(--radius-sm);
	}

	@media (prefers-reduced-motion: reduce) {
		.spin,
		.dot-pending {
			animation: none;
		}
	}
</style>
