<script lang="ts">
	import { downloadText } from '$lib/client/download';

	/**
	 * A new set of two-factor backup codes, shown once (only hashes are
	 * stored). Copy and download stay in the browser.
	 */
	let { codes }: { codes: string[] } = $props();

	let copied = $state('');

	const fileText = $derived(
		[
			'Redports backup codes',
			'Each code works once, in place of the authenticator app or a passkey.',
			'Using one turns two-factor sign-in off until it is set up again.',
			'',
			...codes,
			''
		].join('\n')
	);

	async function copy() {
		try {
			await navigator.clipboard.writeText(codes.join('\n'));
			copied = 'Copied.';
		} catch {
			copied = "Couldn't copy. Select the codes instead.";
		}
	}

	function download() {
		downloadText('redports-backup-codes.txt', fileText, 'text/plain;charset=utf-8');
	}
</script>

<div class="backup-codes callout" role="region" aria-labelledby="backup-codes-heading">
	<p id="backup-codes-heading" class="bc-title">Backup codes</p>
	<p class="bc-hint">
		Each works once, in place of the authenticator app or a passkey. Shown only now: save them somewhere safe.
	</p>
	<ul class="bc-list">
		{#each codes as code (code)}
			<li><code>{code}</code></li>
		{/each}
	</ul>
	<div class="bc-actions">
		<button class="btn btn-secondary" type="button" onclick={copy}>Copy</button>
		<button class="btn btn-secondary" type="button" onclick={download}>Download</button>
		{#if copied}<span class="bc-status" role="status">{copied}</span>{/if}
	</div>
</div>

<style>
	.backup-codes {
		align-self: stretch;
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}

	.bc-title {
		margin: 0;
		font-weight: 600;
	}

	.bc-hint {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
		text-wrap: pretty;
	}

	.bc-list {
		display: grid;
		grid-template-columns: repeat(2, max-content);
		gap: var(--space-2) var(--space-6);
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.bc-list code {
		font-size: var(--text-base);
		font-variant-numeric: tabular-nums;
		letter-spacing: 0.05em;
		user-select: all;
	}

	.bc-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-3);
	}

	.bc-status {
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}
</style>
