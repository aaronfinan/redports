<script lang="ts">
	import { page } from '$app/state';

	/**
	 * The body of an error screen: what happened, in plain words for where it
	 * happened, a way forward, and a reference for support. Used by the root
	 * error page and, inside the app shell, by the dashboard's.
	 */
	let { inApp = false }: { inApp?: boolean } = $props();

	const notFound = $derived(page.status === 404);
	const signedIn = $derived(inApp || Boolean((page.data as { isAuthenticated?: boolean }).isAuthenticated));
	const home = $derived(signedIn ? '/dashboard' : '/');
	const homeLabel = $derived(signedIn ? 'Go to your reports' : 'Go to the home page');
	const requestId = $derived(page.error?.requestId);
	const onReport = $derived(/^\/dashboard\/reports\/(?!new$)[^/]+$/.test(page.url.pathname));
	const offline = $derived(typeof navigator !== 'undefined' && navigator.onLine === false);

	const title = $derived.by(() => {
		if (notFound) return onReport ? "This report doesn't exist" : "This page doesn't exist";
		if (offline) return "You're offline";
		return onReport ? "Couldn't open this report" : 'Something went wrong';
	});

	const text = $derived.by(() => {
		if (notFound) {
			return onReport
				? 'It may have been deleted, or the link belongs to another account. Your reports are on the Reports tab.'
				: 'The link may be old, or the page has moved.';
		}
		if (offline) return 'Connect to the internet, then try again.';
		if (inApp) {
			return 'Redports couldn’t load this screen. Your reports and settings are safe. Try again in a moment.';
		}
		return page.error?.message ?? 'Something went wrong. Try again in a moment.';
	});

	let copied = $state(false);

	async function copyId() {
		if (!requestId) return;
		try {
			await navigator.clipboard.writeText(requestId);
			copied = true;
		} catch {
			copied = false;
		}
	}
</script>

<svelte:head>
	<title>{notFound ? 'Not found' : 'Something went wrong'} - Redports</title>
</svelte:head>

<section class="error-panel" aria-labelledby="error-title">
	<p class="error-status">Error {page.status}</p>
	<h1 id="error-title">{title}</h1>
	<p class="error-text">{text}</p>

	<div class="error-actions">
		{#if !notFound}
			<button class="btn btn-primary btn-block" type="button" onclick={() => location.reload()}>Try again</button>
			<a class="btn btn-secondary btn-block" href={home}>{homeLabel}</a>
		{:else}
			<a class="btn btn-primary btn-block" href={home}>{homeLabel}</a>
		{/if}
	</div>

	{#if requestId && !notFound}
		<div class="error-ref">
			<p>
				If it keeps happening, email
				<a href="mailto:support@redports.app?subject={encodeURIComponent(`Error ${requestId}`)}">support@redports.app</a>
				with this reference:
			</p>
			<p class="error-ref-row">
				<code>{requestId}</code>
				<button class="btn btn-secondary btn-sm copy-btn" type="button" onclick={copyId}>{copied ? 'Copied' : 'Copy'}</button>
			</p>
			<p class="visually-hidden" aria-live="polite">{copied ? 'Reference copied' : ''}</p>
		</div>
	{/if}
</section>

<style>
	.error-panel {
		width: 100%;
		max-width: 28rem;
	}

	.error-status {
		margin: 0;
		font-size: var(--text-sm);
		font-weight: 600;
		color: var(--color-ink-faint);
	}

	h1 {
		margin-top: var(--space-2);
		font-size: var(--text-2xl);
		text-wrap: balance;
	}

	.error-text {
		margin-top: var(--space-3);
		color: var(--color-ink-muted);
		text-wrap: pretty;
	}

	.error-actions {
		display: grid;
		gap: var(--space-3);
		margin-top: var(--space-8);
	}

	.error-actions .btn {
		min-height: 48px;
	}

	.error-ref {
		margin-top: var(--space-8);
		padding-top: var(--space-5);
		border-top: 1px solid var(--color-border);
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}

	.error-ref a {
		color: var(--color-accent);
		font-weight: 600;
	}

	.error-ref-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
		margin-top: var(--space-2);
	}

	.error-ref-row code {
		font-family: var(--font-mono);
		font-size: var(--text-xs);
		overflow-wrap: anywhere;
		color: var(--color-ink);
	}

	.copy-btn {
		min-height: 44px;
		min-width: 44px;
	}
</style>
