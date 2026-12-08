<script lang="ts">
	import { enhance } from '$app/forms';
	import { DEFAULT_REPORT_LIMIT, MAX_REPORT_LIMIT_OVERRIDE, formatDisplayTimestamp } from '@redports/core';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const totalPages = $derived(Math.max(1, Math.ceil(data.total / data.pageSize)));
</script>

<svelte:head>
	<title>Admin users - Redports</title>
</svelte:head>

<div class="page-head">
	<div>
		<h1>Users</h1>
		<p class="page-sub">Accounts, report counts, limits and tips.</p>
	</div>
</div>

{#if form?.inviteSuccess}
	<div class="callout callout-success" role="status">{form.inviteSuccess}</div>
{/if}
{#if form?.inviteError}
	<div class="callout callout-danger" role="alert">{form.inviteError}</div>
{/if}

<section class="panel invite-panel">
	<h2>Invite user</h2>
	<p class="prose">
		Send an invitation email. Redports is free for everyone; set a report limit only if this person needs
		more (or fewer) than the default of {DEFAULT_REPORT_LIMIT} reports.
	</p>

	<form method="POST" action="?/inviteUser" use:enhance class="stack form-stack">
		<div class="field">
			<label class="field-label" for="invite-email">Email</label>
			<input class="input" id="invite-email" name="email" type="email" required autocomplete="off" />
		</div>

		<div class="field">
			<label class="field-label" for="invite-maxReports">Report limit (optional)</label>
			<input
				class="input"
				id="invite-maxReports"
				name="maxReports"
				type="number"
				inputmode="numeric"
				min="1"
				max={MAX_REPORT_LIMIT_OVERRIDE}
				placeholder={`Default: ${DEFAULT_REPORT_LIMIT}`}
			/>
		</div>

		<div class="field checkbox-field">
			<label>
				<input type="checkbox" name="isAdmin" />
				Grant admin access (Users, Tips and Broadcasts in dashboard)
			</label>
		</div>

		<div class="field">
			<label class="field-label" for="invite-reason">Reason (required with a report limit)</label>
			<textarea
				class="input"
				id="invite-reason"
				name="reason"
				rows="2"
				placeholder="Why does this person need a different limit?"
			></textarea>
		</div>

		<button class="btn btn-primary" type="submit">Send invitation</button>
	</form>
</section>

<form method="GET" class="search-form">
	<input
		class="input"
		type="search"
		name="q"
		value={data.search}
		placeholder="Search by email"
		aria-label="Search users"
	/>
	<button class="btn btn-secondary" type="submit">Search</button>
</form>

<div class="panel table-panel">
	<table class="data-table">
		<thead>
			<tr>
				<th></th>
				<th>Email</th>
				<th>Telegram</th>
				<th>Joined</th>
				<th>Reports</th>
				<th>Tips</th>
			</tr>
		</thead>
		<tbody>
			{#each data.users as user (user.id)}
				<tr>
					<td>
						<a href={`/dashboard/admin/users/${user.id}`} class="btn btn-secondary btn-sm">View</a>
					</td>
					<td>{user.email}</td>
					<td>{user.telegramLinked ? 'Linked' : '—'}</td>
					<td>{user.createdAt ? formatDisplayTimestamp(user.createdAt) : '—'}</td>
					<td>
						{user.reportCount} of {user.maxReports}
						{#if user.hasReportLimitOverride}<span class="muted"> (custom)</span>{/if}
					</td>
					<td>
						{#if user.tipTotals.length === 0}
							—
						{:else}
							{user.tipTotals.map((total) => total.label).join(', ')}
						{/if}
					</td>
				</tr>
			{:else}
				<tr>
					<td colspan="6">No users found.</td>
				</tr>
			{/each}
		</tbody>
	</table>
</div>

{#if totalPages > 1}
	<nav class="pagination" aria-label="Users pagination">
		{#if data.page > 1}
			<a
				href={`/dashboard/admin?page=${data.page - 1}${data.search ? `&q=${encodeURIComponent(data.search)}` : ''}`}
				class="btn btn-secondary btn-sm"
			>
				Previous
			</a>
		{/if}
		<span class="pagination-label">Page {data.page} of {totalPages}</span>
		{#if data.page < totalPages}
			<a
				href={`/dashboard/admin?page=${data.page + 1}${data.search ? `&q=${encodeURIComponent(data.search)}` : ''}`}
				class="btn btn-secondary btn-sm"
			>
				Next
			</a>
		{/if}
	</nav>
{/if}

<style>
	.invite-panel {
		margin-bottom: var(--space-6);
	}

	.form-stack {
		gap: var(--space-4);
	}

	.checkbox-field label {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-size: var(--text-sm);
	}

	.search-form {
		display: flex;
		gap: var(--space-3);
		margin-bottom: var(--space-6);
	}

	.search-form .input {
		flex: 1;
	}

	.table-panel {
		padding: 0;
		overflow-x: auto;
	}

	.muted {
		color: var(--color-ink-muted);
		font-size: var(--text-xs);
	}

	.pagination {
		display: flex;
		align-items: center;
		gap: var(--space-4);
		margin-top: var(--space-6);
	}

	.pagination-label {
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}

</style>
