<script lang="ts">
	import { page } from '$app/state';
	import GitHubButton from '$lib/components/GitHubButton.svelte';
	import PhonePreview from '$lib/components/marketing/PhonePreview.svelte';
	import { DEFAULT_REPORT_LIMIT, moreReportsMailto } from '@redports/core';

	const steps = [
		{
			title: 'Connect a Red61 report',
			body: 'Add the shareable link and shareable login details for your Full Sales report.'
		},
		{
			title: 'Choose where updates go',
			body: 'A notification on your phone or PC, a Telegram message, both, or neither. Pick a time, and whether you hear every day or only when sales change.'
		},
		{
			title: 'Live Stats',
			body: 'Every time Redports opens, it fetches fresh figures from Red61, with totals and every performance.'
		}
	];
</script>

<svelte:head>
	<title>Redports - Live Red61 reports on your phone</title>
	<meta name="description" content="See your Red61 sales live in Redports on the web or in the app, with a daily notification at a time you choose." />
	<link rel="canonical" href="{page.url.origin}/" />
	<meta property="og:type" content="website" />
	<meta property="og:url" content="{page.url.origin}/" />
	<meta property="og:site_name" content="Redports" />
	<meta property="og:title" content="Redports - Live Red61 reports on your phone" />
	<meta property="og:description" content="See your Red61 sales live in Redports on the web or in the app, with a daily notification at a time you choose." />
	<meta property="og:image" content="{page.url.origin}/og-image.png" />
	<meta property="og:image:width" content="1200" />
	<meta property="og:image:height" content="630" />
	<meta property="og:image:alt" content="Redports: Live Red61 reports on your phone." />
	<meta name="twitter:card" content="summary_large_image" />
	<meta name="twitter:image" content="{page.url.origin}/og-image.png" />
	<meta name="twitter:title" content="Redports - Live Red61 reports on your phone" />
	<meta name="twitter:description" content="See your Red61 sales live in Redports on the web or in the app, with a daily notification at a time you choose." />
</svelte:head>

<section class="hero">
	<div class="container hero-grid">
		<div class="hero-copy">
			<h1>Live Red61 reports on your phone.</h1>
			<p class="hero-sub prose">
				Live figures from a Red61 Full Sales report every time the app opens, and a daily notification at a time you choose.
			</p>
			<p class="hero-platforms">Installs as an app on iPhone, Android and computers. Telegram messages if you need them instead.</p>
			<div class="cluster hero-actions">
				<a href="/signup" class="btn btn-primary">Get started</a>
				<a href="#how-it-works" class="btn btn-secondary">How it works</a>
			</div>
			<p class="hero-note">{page.data.tipsEnabled ? 'Free (tips accepted).' : 'Free.'}</p>
		</div>
		<div class="hero-visual">
			<PhonePreview />
		</div>
	</div>
</section>

<section id="how-it-works" class="section">
	<div class="container">
		<h2>How it works</h2>
		<ol class="steps">
			{#each steps as step, index (step.title)}
				<li class="step">
					<span class="step-number">{index + 1}</span>
					<div>
						<h3>{step.title}</h3>
						<p class="prose">{step.body}</p>
					</div>
				</li>
			{/each}
		</ol>
	</div>
</section>

<section id="privacy" class="section privacy-section">
	<div class="container privacy-inner">
		<h2>Sales figures aren't stored</h2>
		<p class="prose">
			Redports doesn't store your sales figures. Each time you open the app, or your daily update is due, they are fetched fresh from Red61, sent to you, and discarded.
		</p>
		<p class="prose">
			Figures can be hidden from lock-screen notifications, and history lives on your own device.
			<a href="/privacy">Read exactly what is kept</a>.
		</p>
	</div>
</section>

<section id="free" class="section section-alt free-section">
	<div class="container free-inner">
		{#if page.data.tipsEnabled}
			<h2>Free forever.</h2>
			<p class="prose">
				Redports is free. Tips keep it running. If it saves you time, leave a one-off or monthly tip of any amount from the Account page.
			</p>
		{:else}
			<h2>Free</h2>
		{/if}
		<ul class="free-points" role="list">
			<li>Up to {DEFAULT_REPORT_LIMIT} reports per account. Gotta stop spam accounts somehow... Need more? <a href={moreReportsMailto()}>Get in touch</a>.</li>
			<li>Live figures, daily notifications and Telegram (optional) are all included.</li>
		</ul>
		<div class="own-copy">
			<p class="prose">
				Rather run your own copy? The code is on GitHub, free for you or your organisation to set up yourselves.
			</p>
			<GitHubButton />
		</div>
	</div>
</section>

<section class="section cta-section">
	<div class="container cta-inner">
		<h2>Sick of pulling Red61 reports?</h2>
		<a href="/signup" class="btn btn-primary">Create an account</a>
	</div>
</section>

<style>
	.hero {
		padding-block: var(--space-24) var(--space-16);
	}

	@media (max-width: 640px) {
		.hero {
			padding-block: var(--space-12) var(--space-10);
		}

		.section {
			padding-block: var(--space-12);
		}
	}

	.hero-grid {
		display: grid;
		grid-template-columns: 1.1fr 0.9fr;
		gap: var(--space-12);
		align-items: center;
	}

	@media (max-width: 860px) {
		.hero-grid {
			grid-template-columns: 1fr;
		}
	}

	.hero-copy h1 {
		font-size: var(--text-hero);
		max-width: 16ch;
	}

	.hero-sub {
		margin-top: var(--space-5);
		font-size: var(--text-md);
		color: var(--color-ink-muted);
	}

	.hero-platforms {
		margin-top: var(--space-4);
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
		font-weight: 500;
	}

	.hero-actions {
		margin-top: var(--space-8);
		gap: var(--space-4);
	}

	.hero-note {
		margin-top: var(--space-4);
		font-size: var(--text-sm);
		color: var(--color-ink-faint);
	}

	.hero-visual {
		display: flex;
		justify-content: center;
	}

	.section {
		padding-block: var(--space-20);
	}

	.section-alt {
		background: var(--color-surface-sunken);
	}

	.section h2 {
		font-size: var(--text-2xl);
		max-width: 24ch;
	}

	.steps {
		list-style: none;
		margin: var(--space-10) 0 0;
		padding: 0;
		display: grid;
		gap: var(--space-8);
		grid-template-columns: repeat(3, 1fr);
	}

	@media (max-width: 860px) {
		.steps {
			grid-template-columns: 1fr;
		}
	}

	.step {
		display: flex;
		gap: var(--space-4);
	}

	.step-number {
		flex-shrink: 0;
		width: 2.25rem;
		height: 2.25rem;
		display: flex;
		align-items: center;
		justify-content: center;
		border-radius: var(--radius-full);
		background: var(--color-accent-tint);
		color: var(--color-accent);
		font-weight: 700;
		font-size: var(--text-sm);
	}

	.step h3 {
		font-size: var(--text-md);
		margin-bottom: var(--space-2);
	}

	.step p {
		color: var(--color-ink-muted);
		font-size: var(--text-sm);
	}

	.privacy-section {
		scroll-margin-top: var(--space-16);
	}

	.privacy-inner .prose {
		margin-top: var(--space-4);
		max-width: 56ch;
		color: var(--color-ink-muted);
	}

	.privacy-inner a {
		color: var(--color-accent);
		font-weight: 600;
	}

	.free-section {
		scroll-margin-top: var(--space-16);
	}

	.free-inner .prose {
		margin-top: var(--space-4);
		max-width: 56ch;
		color: var(--color-ink-muted);
	}

	.free-points {
		list-style: none;
		margin: var(--space-6) 0 0;
		padding: 0;
		display: grid;
		gap: var(--space-3);
		max-width: 56ch;
	}

	.free-points li {
		position: relative;
		padding-left: var(--space-6);
		color: var(--color-ink);
	}

	.free-points li::before {
		content: '';
		position: absolute;
		left: var(--space-1);
		top: 0.55em;
		width: 0.5rem;
		height: 0.5rem;
		border-radius: var(--radius-full);
		background: var(--color-accent);
	}

	.free-points a {
		color: var(--color-accent);
		font-weight: 600;
	}

	.own-copy {
		margin-top: var(--space-10);
		padding-top: var(--space-8);
		border-top: 1px solid var(--color-border);
		max-width: 56ch;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-4);
	}

	.own-copy .prose {
		margin-top: 0;
	}

	.cta-section {
		text-align: center;
	}

	.cta-inner {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--space-6);
	}

	.cta-inner h2 {
		max-width: 20ch;
	}
</style>
