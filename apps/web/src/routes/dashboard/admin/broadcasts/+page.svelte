<script lang="ts">
	import { formatDisplayTimestamp } from '@redports/core';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
</script>

<svelte:head>
	<title>Broadcasts - Admin - Redports</title>
</svelte:head>

<div class="page-head">
	<div>
		<h1>Broadcasts</h1>
		<p class="page-sub">
			Send an outage or feature announcement to everyone with a notification device or linked Telegram.
		</p>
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
		<h2>Compose broadcast</h2>
		<form method="POST" action="?/sendBroadcast" class="stack form-stack">
			<div class="field">
				<label class="field-label" for="title">Title</label>
				<input class="input" id="title" name="title" required maxlength="120" />
			</div>
			<div class="field">
				<label class="field-label" for="message">Message</label>
				<textarea
					class="input"
					id="message"
					name="message"
					rows="8"
					required
					maxlength="3500"
					placeholder="Describe the outage, maintenance window, or new feature."
				></textarea>
				<span class="field-hint">
					People with app notifications get a push (the first 300 characters show). Everyone else with Telegram linked gets the full message there.
				</span>
			</div>
			<button class="btn btn-primary" type="submit">Queue broadcast</button>
		</form>
	</section>

	<section class="panel">
		<h2>Recent broadcasts</h2>
		{#if data.broadcasts.length === 0}
			<p class="prose">No broadcasts sent yet.</p>
		{:else}
			<ul class="broadcast-list">
				{#each data.broadcasts as broadcast (broadcast.id)}
					<li>
						<a href={`/dashboard/admin/broadcasts?id=${broadcast.id}`}>
							<strong>{broadcast.title}</strong>
							<span>{formatDisplayTimestamp(broadcast.created_at)}</span>
							<span class="status">{broadcast.status}</span>
							<span class="counts">
								{broadcast.sent_count} sent · {broadcast.failed_count} failed ·
								{broadcast.skipped_count} skipped
							</span>
						</a>
					</li>
				{/each}
			</ul>
		{/if}
	</section>
</div>

{#if data.selected?.broadcast}
	<section class="panel detail-panel">
		<h2>{data.selected.broadcast.title}</h2>
		<p class="prose">{data.selected.broadcast.message}</p>
		<p class="meta">
			Status: {data.selected.broadcast.status} ·
			{data.selected.broadcast.sent_count} sent ·
			{data.selected.broadcast.failed_count} failed ·
			{data.selected.broadcast.skipped_count} skipped
		</p>

		<div class="table-panel">
			<table class="data-table">
				<thead>
					<tr>
						<th>User</th>
						<th>Channel</th>
						<th>Status</th>
						<th>Attempts</th>
						<th>Error</th>
					</tr>
				</thead>
				<tbody>
					{#each data.selected.deliveries as delivery (delivery.id)}
						<tr>
							<td>
								{(delivery.profiles as { email?: string } | null)?.email ?? delivery.user_id}
							</td>
							<td>{delivery.channel}</td>
							<td>{delivery.status}</td>
							<td>{delivery.attempts}</td>
							<td>{delivery.error ?? '—'}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	</section>
{/if}

<style>
	.grid {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: var(--space-6);
	}

	.form-stack {
		gap: var(--space-4);
	}

	.broadcast-list {
		list-style: none;
		padding: 0;
		margin: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}

	.broadcast-list a {
		display: grid;
		gap: var(--space-1);
		text-decoration: none;
		color: inherit;
		padding: var(--space-3);
		border-radius: var(--radius-md);
		background: var(--color-surface-sunken);
	}

	.broadcast-list .status,
	.broadcast-list .counts,
	.meta {
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
	}

	.detail-panel {
		margin-top: var(--space-6);
	}

	.table-panel {
		overflow-x: auto;
	}

	@media (max-width: 900px) {
		.grid {
			grid-template-columns: 1fr;
		}
	}
</style>
