<script lang="ts">
	import { TEHO_STUDIO_URL } from '$lib/constants/teho';

	interface Props {
		variant?: 'billing' | 'compact';
		class?: string;
	}

	let { variant = 'compact', class: className = '' }: Props = $props();
</script>

{#snippet wordmark()}
	<a class="teho-wordmark" href={TEHO_STUDIO_URL} target="_blank" rel="noreferrer" aria-label="Teho">teho</a>
{/snippet}

{#if variant === 'billing'}
	<div class="teho-credit teho-credit-billing {className}">
		<p class="teho-credit-lead">A {@render wordmark()} studio project</p>
	</div>
{:else}
	<p class="teho-credit teho-credit-compact {className}">
		A {@render wordmark()} studio project
	</p>
{/if}

<style>
	.teho-credit {
		margin: 0;
	}

	.teho-credit a {
		color: inherit;
		font-weight: 600;
		text-decoration: underline;
		text-decoration-color: color-mix(in srgb, currentColor 35%, transparent);
		text-underline-offset: 0.15em;
	}

	.teho-credit a:hover {
		color: var(--color-ink);
	}

	/* Teho wordmark: lowercase Young Serif in Teho cobalt. */
	.teho-credit a.teho-wordmark {
		font-family: 'Teho Wordmark', 'Young Serif', Georgia, serif;
		font-weight: 400;
		font-size: 1.08em;
		letter-spacing: -0.02em;
		color: #3b5bdb;
		text-decoration: none;
	}

	.teho-credit a.teho-wordmark:hover {
		color: #3b5bdb;
		text-decoration: underline;
		text-decoration-color: color-mix(in srgb, #3b5bdb 40%, transparent);
	}

	/* Inside the app (Account, sidebar) the credit stays in ink: one accent
	   colour per screen (DESIGN.md). Teho cobalt stays on the marketing footer. */
	.teho-credit-billing a.teho-wordmark,
	.teho-credit-compact a.teho-wordmark,
	.teho-credit-billing a.teho-wordmark:hover,
	.teho-credit-compact a.teho-wordmark:hover {
		color: var(--color-ink);
		text-decoration-color: color-mix(in srgb, currentColor 40%, transparent);
	}

	.teho-credit-billing {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.teho-credit-lead {
		margin: 0;
		font-size: var(--text-md);
		font-weight: 600;
		color: var(--color-ink);
	}

	.teho-credit-compact {
		font-size: var(--text-xs);
		color: var(--color-ink-faint);
		text-align: center;
	}
</style>
