<script lang="ts">
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const on = $derived(form?.saved ? form.saved === 'on' : data.found && data.on);
</script>

<svelte:head>
	<title>Feature emails - Redports</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<h1>Feature emails</h1>

{#if !data.found}
	<p class="lede">This link doesn't work any more. Log in and change the setting on the Account page.</p>
	<p class="switch-link"><a href="/dashboard/account#feature-emails">Account page</a></p>
{:else}
	<p class="lede">
		For <strong>{data.email}</strong>. Service notices, such as outages, and sign-in emails always arrive.
	</p>

	{#if form?.error}
		<div class="callout callout-danger" role="alert">{form.error}</div>
	{/if}
	{#if form?.saved}
		<div class="callout callout-success" role="status">
			{form.saved === 'off' ? 'Feature emails turned off.' : 'Feature emails turned on.'}
		</div>
	{/if}

	<!-- The token stays in the address so the page still loads after the post. -->
	<form method="POST" action={`?token=${encodeURIComponent(data.token)}&/${on ? 'off' : 'on'}`} class="stack">
		<input type="hidden" name="token" value={data.token} />
		<button class={on ? 'btn btn-primary btn-block' : 'btn btn-secondary btn-block'} type="submit">
			{on ? 'Turn off feature emails' : 'Turn feature emails back on'}
		</button>
	</form>
{/if}

<style>
	h1 {
		font-size: var(--text-xl);
		margin-bottom: var(--space-2);
	}

	.lede {
		color: var(--color-ink-muted);
		font-size: var(--text-sm);
		margin-bottom: var(--space-6);
	}

	.callout {
		margin-bottom: var(--space-4);
	}

	.switch-link {
		margin-top: var(--space-6);
		font-size: var(--text-sm);
		text-align: center;
	}
</style>
