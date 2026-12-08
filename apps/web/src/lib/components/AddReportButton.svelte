<script lang="ts">
	interface Usage {
		reportCount: number;
		maxReports: number;
	}

	let {
		usage,
		block = false,
		class: className = '',
		label = 'Add report'
	}: {
		usage: Usage;
		block?: boolean;
		class?: string;
		label?: string;
	} = $props();

	// At the cap the add page explains the limit and how to ask for more.
	let atLimit = $derived(usage.reportCount >= usage.maxReports);
</script>

<a
	href="/dashboard/reports/new"
	class="btn {atLimit ? 'btn-secondary' : 'btn-primary'} {block ? 'btn-block' : ''} {className}"
	title={atLimit ? `Limit of ${usage.maxReports} reports reached.` : undefined}
>
	{label}
</a>
