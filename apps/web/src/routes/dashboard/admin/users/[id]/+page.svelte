<script lang="ts">
	import { enhance } from '$app/forms';
	import { DEFAULT_REPORT_LIMIT, MAX_REPORT_LIMIT_OVERRIDE, formatDisplayTimestamp } from '@redports/core';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
</script>

<svelte:head>
	<title>{data.user.email} - Admin - Redports</title>
</svelte:head>

<div class="page-head">
	<div>
		<p class="breadcrumb"><a href="/dashboard/admin">Users</a></p>
		<h1>{data.user.email}</h1>
	</div>
</div>

{#if form?.success}
	<div class="callout callout-success" role="status">{form.success}</div>
{/if}
{#if form?.error}
	<div class="callout callout-danger" role="alert">{form.error}</div>
{/if}

<div class="grid">
	<section class="panel">
		<h2>Account overview</h2>
		<dl class="detail-grid">
			<div>
				<dt>Telegram</dt>
				<dd>{data.user.telegramLinked ? 'Linked' : 'Not linked'}</dd>
			</div>
			<div>
				<dt>Joined</dt>
				<dd>{data.user.createdAt ? formatDisplayTimestamp(data.user.createdAt) : '—'}</dd>
			</div>
			<div>
				<dt>Reports</dt>
				<dd>{data.user.reportCount} of {data.user.maxReports}</dd>
			</div>
			<div>
				<dt>Tips (all time)</dt>
				<dd>
					{data.user.tipTotals.length === 0 ? '—' : data.user.tipTotals.map((total) => total.label).join(', ')}
				</dd>
			</div>
		</dl>
	</section>

	<section class="panel">
		<h2>Report limit</h2>
		<p class="prose">
			The default is {DEFAULT_REPORT_LIMIT} reports. Lowering a limit never removes or pauses existing reports; it
			only stops new ones.
		</p>

		<form method="POST" action="?/setReportLimit" use:enhance class="stack form-stack">
			<div class="field">
				<label class="field-label" for="maxReports">Report limit</label>
				<input
					class="input"
					id="maxReports"
					name="maxReports"
					type="number"
					inputmode="numeric"
					min="1"
					max={MAX_REPORT_LIMIT_OVERRIDE}
					required
					value={data.override?.max_reports ?? DEFAULT_REPORT_LIMIT}
				/>
			</div>

			<div class="field">
				<label class="field-label" for="reason">Reason</label>
				<textarea
					class="input"
					id="reason"
					name="reason"
					rows="2"
					required
					placeholder="Why does this account need a different limit?"
				>{data.override?.reason ?? ''}</textarea>
			</div>

			<button class="btn btn-primary" type="submit">Save report limit</button>
		</form>

		{#if data.override}
			<form method="POST" action="?/removeReportLimit" use:enhance class="remove-form">
				<button class="btn btn-ghost btn-sm" type="submit">Reset to default ({DEFAULT_REPORT_LIMIT})</button>
			</form>
		{/if}
	</section>

	<section class="panel">
		<h2>Monthly tip</h2>
		{#if data.tips.monthlyTips.length === 0}
			<p class="prose">No monthly tip.</p>
		{:else}
			<ul class="tip-list">
				{#each data.tips.monthlyTips as monthly (monthly.startedAt)}
					<li>
						<strong>{monthly.label} a month</strong>
						<span class="muted">
							{monthly.status}{monthly.cancelAtPeriodEnd ? ', cancels at period end' : ''} · since
							{formatDisplayTimestamp(monthly.startedAt)}
						</span>
					</li>
				{/each}
			</ul>
		{/if}
	</section>

	<section class="panel">
		<h2>Tip history</h2>
		{#if data.tips.history.length === 0}
			<p class="prose">No tips yet.</p>
		{:else}
			<ul class="tip-list">
				{#each data.tips.history as tip (tip.id)}
					<li>
						<strong>{tip.label}</strong>
						<span class="muted">{tip.kind === 'monthly' ? 'Monthly' : 'One-off'} · {formatDisplayTimestamp(tip.paidAt)}</span>
					</li>
				{/each}
			</ul>
		{/if}
	</section>
</div>

<style>
	.breadcrumb {
		margin: 0 0 var(--space-2);
		font-size: var(--text-xs);
	}

	.breadcrumb a {
		color: var(--color-accent);
		text-decoration: none;
		font-weight: 600;
	}

	.grid {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: var(--space-6);
	}

	.detail-grid {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: var(--space-4);
		margin: 0 0 var(--space-4);
	}

	.detail-grid dt {
		font-size: var(--text-xs);
		color: var(--color-ink-faint);
		margin-bottom: var(--space-1);
	}

	.detail-grid dd {
		margin: 0;
		font-size: var(--text-sm);
		font-weight: 600;
	}

	.form-stack {
		gap: var(--space-4);
	}

	.remove-form {
		margin-top: var(--space-4);
	}

	.tip-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: var(--space-3);
	}

	.tip-list li {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: var(--space-2);
		font-size: var(--text-sm);
	}

	.muted {
		color: var(--color-ink-muted);
	}

	@media (max-width: 900px) {
		.grid,
		.detail-grid {
			grid-template-columns: 1fr;
		}
	}
</style>
