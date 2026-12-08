<script lang="ts">
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	const monthLabel = (month: string) =>
		new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-GB', {
			month: 'long',
			year: 'numeric',
			timeZone: 'UTC'
		});
</script>

<svelte:head>
	<title>Tips - Admin - Redports</title>
</svelte:head>

<div class="page-head">
	<div>
		<h1>Tips</h1>
		<p class="page-sub">Totals for the last 12 months, by month and currency. Currencies are never added together.</p>
	</div>
</div>

<div class="stats">
	<div class="panel stat">
		<span class="stat-label">Active monthly tippers</span>
		<span class="stat-value">{data.overview.monthlyTippers}</span>
	</div>
	<div class="panel stat">
		<span class="stat-label">Tips in the last 12 months</span>
		<span class="stat-value">{data.overview.tipCount}</span>
	</div>
</div>

<div class="panel table-panel">
	<table class="data-table">
		<thead>
			<tr>
				<th>Month</th>
				<th>Currency</th>
				<th>Tips</th>
				<th>Total</th>
			</tr>
		</thead>
		<tbody>
			{#each data.overview.byMonth as row (`${row.month}-${row.currency}`)}
				<tr>
					<td>{monthLabel(row.month)}</td>
					<td>{row.currency}</td>
					<td>{row.count}</td>
					<td>{row.label}</td>
				</tr>
			{:else}
				<tr>
					<td colspan="4">No tips yet.</td>
				</tr>
			{/each}
		</tbody>
	</table>
</div>

<style>
	.stats {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
		gap: var(--space-4);
		margin-bottom: var(--space-6);
	}

	.stat {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}

	.stat-label {
		font-size: var(--text-xs);
		color: var(--color-ink-faint);
	}

	.stat-value {
		font-size: var(--text-2xl, 1.5rem);
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}

	.table-panel {
		padding: 0;
		overflow-x: auto;
	}
</style>
