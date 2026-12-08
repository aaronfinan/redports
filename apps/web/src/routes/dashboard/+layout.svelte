<script lang="ts">
	import type { Snippet } from 'svelte';
	import { page } from '$app/state';
	import { invalidateAll } from '$app/navigation';
	import AddReportButton from '$lib/components/AddReportButton.svelte';
	import BrandWordmark from '$lib/components/BrandWordmark.svelte';
	import InstallAppButton from '$lib/components/InstallAppButton.svelte';
	import OtherAccountsHistory from '$lib/components/OtherAccountsHistory.svelte';
	import SignOutButton from '$lib/components/SignOutButton.svelte';
	import TehoProductCredit from '$lib/components/TehoProductCredit.svelte';
	import TipJar from '$lib/components/TipJar.svelte';
	import { provideTipJar } from '$lib/tip-jar.svelte';
	import { PUBLIC_VAPID_PUBLIC_KEY } from '$env/static/public';
	import { onMount } from 'svelte';
	import { requestPersistentStorage } from '$lib/client/history';
	import { syncSubscription } from '$lib/client/push';
	import { installState } from '$lib/install.svelte';
	import { isSetupUrl } from '$lib/report-setup';
	import type { LayoutData } from './$types';

	let { data, children }: { data: LayoutData; children: Snippet } = $props();

	const tipJar = provideTipJar();
	const tipCancelled = $derived(page.url.searchParams.get('tip') === 'cancelled');

	function openTipJar(event: MouseEvent) {
		event.preventDefault();
		tipJar.open();
	}

	const navItems = [
		{ href: '/dashboard', label: 'Reports', match: (path: string) => path === '/dashboard' },
		{
			href: '/dashboard/account',
			label: 'Account',
			match: (path: string) => path.startsWith('/dashboard/account')
		},
		{
			href: '/dashboard/help',
			label: 'Help',
			match: (path: string) => path.startsWith('/dashboard/help')
		}
	];

	// The phone tab bar: the app's main places, one tap away.
	const inSetup = $derived(isSetupUrl(page.url));
	const tabItems = [
		{ href: '/dashboard', label: 'Reports', icon: 'reports', match: (path: string) => path === '/dashboard' || (path.startsWith('/dashboard/reports/') && path !== '/dashboard/reports/new' && !inSetup) },
		// Step 2 of setup is the report page with ?setup=1: still "Add".
		{ href: '/dashboard/reports/new', label: 'Add', icon: 'add', match: (path: string) => path === '/dashboard/reports/new' || (path.startsWith('/dashboard/reports/') && inSetup) },
		{ href: '/dashboard/account', label: 'Account', icon: 'account', match: (path: string) => path.startsWith('/dashboard/account') },
		{ href: '/dashboard/help', label: 'Help', icon: 'help', match: (path: string) => path.startsWith('/dashboard/help') }
	] as const;

	const adminNavItems = [
		{
			href: '/dashboard/admin',
			label: 'Users',
			match: (path: string) => path === '/dashboard/admin' || path.startsWith('/dashboard/admin/users')
		},
		{
			href: '/dashboard/admin/tips',
			label: 'Tips',
			match: (path: string) => path.startsWith('/dashboard/admin/tips')
		},
		{
			href: '/dashboard/admin/broadcasts',
			label: 'Broadcasts',
			match: (path: string) => path.startsWith('/dashboard/admin/broadcasts')
		}
	];

	// Installed apps keep on-device history best; ask the browser not to
	// evict it.
	$effect(() => {
		if (installState.standalone || installState.installed) void requestPersistentStorage();
	});

	// Re-sync this device's push subscription on every load: it
	// records the current sign-in session, covers Safari (which never fires
	// pushsubscriptionchange) and re-subscribes after a VAPID key change.
	// Never prompts: it does nothing unless notifications are already on.
	onMount(() => {
		void syncSubscription(PUBLIC_VAPID_PUBLIC_KEY).then((state) => {
			// Only pages that counted devices say "none"; null or missing means not counted.
			const shownCount = (page.data as { pushDeviceCount?: number | null }).pushDeviceCount;
			const noDevicesShown = typeof shownCount === 'number' && shownCount === 0;
			if (state === 'resubscribed' || (state === 'synced' && noDevicesShown)) {
				// The banner and device list show the server's view; refresh it.
				void invalidateAll();
			}
		});
	});

	const isAdminSection = $derived(page.url.pathname.startsWith('/dashboard/admin'));

	// Phone top bar: the wordmark on the main tabs; a back chevron and the
	// screen's title one level down.
	const subPage = $derived.by((): { back: string; backLabel: string; title: string } | null => {
		const path = page.url.pathname;
		if (path === '/dashboard/reports/new') return { back: '/dashboard', backLabel: 'Reports', title: 'Add a report' };
		if (path.startsWith('/dashboard/reports/')) {
			const name = (page.data as { report?: { name?: string } }).report?.name;
			return { back: '/dashboard', backLabel: 'Reports', title: inSetup ? 'Choose updates' : (name ?? 'Report') };
		}
		if (path.startsWith('/dashboard/admin/users/')) return { back: '/dashboard/admin', backLabel: 'Users', title: 'User' };
		return null;
	});

	// Pages here are sent with Cache-Control: no-store, but a browser can
	// still restore one from its back/forward cache. Hide it and re-run the
	// loads: a signed-out session redirects to login instead of showing
	// account data again.
	let revalidating = $state(false);

	async function handlePageShow(event: PageTransitionEvent) {
		if (!event.persisted) return;
		revalidating = true;
		try {
			await invalidateAll();
			revalidating = false;
		} catch {
			location.reload();
		}
	}
</script>

<svelte:window onpageshow={handlePageShow} />

{#if data.tipsEnabled}
	<TipJar bind:open={tipJar.isOpen} currency={data.tipCurrency} />
{/if}

<div class="dash-shell" class:revalidating aria-busy={revalidating}>
	<header class="dash-mobile-bar app-header">
		<div class="container app-header-inner" class:has-back={subPage}>
			{#if subPage}
				<a class="header-back" href={subPage.back} aria-label={`Back to ${subPage.backLabel}`}>
					<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"
						><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" /></svg
					>
				</a>
				<span class="header-title">{subPage.title}</span>
			{:else}
				<BrandWordmark href="/dashboard" />
			{/if}
		</div>
	</header>

	<!-- Wide screens only. On phones the tab bar and Account carry all of this. -->
	<aside id="dash-sidebar" class="dash-sidebar">
		<BrandWordmark class="dash-sidebar-wordmark" href="/dashboard" />

		<nav class="dash-nav dash-nav-main" aria-label="Dashboard">
			{#each navItems as item (item.href)}
				<a
					href={item.href}
					class="dash-nav-link"
					class:active={item.match(page.url.pathname)}
					aria-current={item.match(page.url.pathname) ? 'page' : undefined}
				>
					{item.label}
				</a>
			{/each}
		</nav>

		{#if data.isAdmin}
			<nav class="dash-nav dash-nav-admin" aria-label="Admin">
				<p class="dash-nav-label">Admin</p>
				{#each adminNavItems as item (item.href)}
					<a
						href={item.href}
						class="dash-nav-link"
						class:active={item.match(page.url.pathname)}
						aria-current={item.match(page.url.pathname) ? 'page' : undefined}
					>
						{item.label}
					</a>
				{/each}
			</nav>
		{/if}

		<AddReportButton usage={data.usage} block class="dash-sidebar-add" />

		<InstallAppButton />

		<p class="dash-usage">
			<span class="dash-usage-count">{data.usage.reportCount} of {data.usage.maxReports}</span> reports
		</p>

		<SignOutButton userId={data.userId} />

		<TehoProductCredit variant="compact" class="dash-teho-credit" />
	</aside>

	<div class="dash-main">
		<main class="container dash-content" class:dash-content-wide={isAdminSection}>
			{#if !isAdminSection}
				<OtherAccountsHistory userId={data.userId} />
			{/if}
			{#if tipCancelled}
				<div class="callout callout-flow" role="status">No tip taken. Nothing was charged.</div>
			{/if}
			{@render children()}
		</main>
		{#if !isAdminSection && data.tipsEnabled}
			<footer class="container dash-footer">
				<p>
					Redports is free.
					<a href="/dashboard/account#tip-jar" onclick={openTipJar}>Leave a tip</a>
				</p>
			</footer>
		{/if}
	</div>

	<nav class="tab-bar" aria-label="App">
		{#each tabItems as item (item.href)}
			{@const active = item.match(page.url.pathname)}
			<a href={item.href} class="tab" class:active aria-current={active ? 'page' : undefined}>
				<svg class="tab-icon" viewBox="0 0 24 24" aria-hidden="true">
					{#if item.icon === 'reports'}
						<path d="M5 4h14v16H5zM9 9h6M9 13h6M9 17h3" />
					{:else if item.icon === 'add'}
						<path d="M12 5v14M5 12h14" />
					{:else if item.icon === 'account'}
						<circle cx="12" cy="8" r="3.5" /><path d="M5 20c1-3.5 3.8-5.5 7-5.5s6 2 7 5.5" />
					{:else}
						<circle cx="12" cy="12" r="8.5" /><path d="M9.6 9.5a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.4M12 16.8v.2" />
					{/if}
				</svg>
				<span>{item.label}</span>
			</a>
		{/each}
	</nav>
</div>

<style>
	.dash-shell.revalidating {
		visibility: hidden;
	}

	.dash-shell {
		display: grid;
		grid-template-columns: 15rem minmax(0, 1fr);
		min-height: 100dvh;
	}

	.dash-mobile-bar {
		display: none;
	}

	.dash-sidebar {
		position: sticky;
		top: 0;
		align-self: start;
		height: 100dvh;
		display: flex;
		flex-direction: column;
		gap: var(--space-6);
		padding: var(--space-6);
		border-right: 1px solid var(--color-border);
		background: var(--color-surface);
	}

	.dash-sidebar :global(.dash-sidebar-wordmark) {
		display: block;
		font-size: var(--text-md);
	}

	.tab-bar {
		display: none;
	}

	.dash-nav {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}

	.dash-nav-admin {
		padding-top: var(--space-4);
		border-top: 1px solid var(--color-border);
	}

	.dash-nav-label {
		margin: 0 0 var(--space-2);
		padding: 0 var(--space-3);
		font-size: var(--text-xs);
		color: var(--color-ink-faint);
	}

	.dash-nav-link {
		padding: var(--space-2) var(--space-3);
		border-radius: var(--radius-md);
		text-decoration: none;
		font-size: var(--text-sm);
		font-weight: 500;
		color: var(--color-ink-muted);
	}

	.dash-nav-link:hover {
		background: var(--color-surface-sunken);
		color: var(--color-ink);
	}

	.dash-nav-link.active {
		background: var(--color-accent-tint);
		color: var(--color-accent);
		font-weight: 600;
	}

	.dash-usage {
		margin: auto 0 0;
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
	}

	.dash-usage-count {
		font-weight: 650;
		color: var(--color-ink);
		font-variant-numeric: tabular-nums;
	}

	.dash-footer {
		max-width: 56rem;
		padding-bottom: calc(var(--space-8) + env(safe-area-inset-bottom));
	}

	.dash-footer p {
		margin: 0;
		padding-top: var(--space-5);
		border-top: 1px solid var(--color-border);
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}

	.dash-footer a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		margin-left: var(--space-1);
		color: var(--color-ink);
		font-weight: 600;
		text-decoration: underline;
		text-decoration-color: var(--color-border-strong);
		text-underline-offset: 0.2em;
	}

	.dash-footer a:hover {
		color: var(--color-accent);
		text-decoration-color: currentColor;
	}

	:global(.dash-teho-credit) {
		text-align: left;
	}

	.dash-main {
		min-width: 0;
	}

	.dash-content {
		padding-block: var(--space-10);
		max-width: 56rem;
	}

	.dash-content-wide {
		max-width: 72rem;
	}

	@media (max-width: 860px) {
		.dash-shell {
			grid-template-columns: minmax(0, 1fr);
			grid-template-rows: auto 1fr;
		}

		.dash-mobile-bar {
			display: block;
			grid-column: 1 / -1;
		}

		.dash-sidebar {
			display: none;
		}

		.dash-content {
			padding-block: var(--space-6);
		}

		.dash-shell {
			/* Read by sticky action bars so they sit above the tab bar. */
			--tab-bar-height: calc(3.75rem + env(safe-area-inset-bottom));
			--sticky-bottom: var(--tab-bar-height);
			--sticky-safe-bottom: 0px;
			padding-bottom: var(--tab-bar-height);
		}

		.app-header-inner.has-back {
			justify-content: flex-start;
			gap: var(--space-1);
			padding-block: var(--space-1);
			min-height: calc(var(--space-4) * 2 + 1.625rem);
		}

		.header-back {
			display: inline-flex;
			align-items: center;
			justify-content: center;
			width: 44px;
			height: 44px;
			margin-left: calc(var(--space-3) * -1);
			flex: none;
			border-radius: var(--radius-md);
			color: var(--color-ink);
		}

		.header-back:hover {
			background: var(--color-surface-sunken);
		}

		.header-title {
			min-width: 0;
			overflow: hidden;
			text-overflow: ellipsis;
			white-space: nowrap;
			font-size: var(--text-md);
			font-weight: 650;
		}

		/* The top bar's chevron replaces in-page back links. */
		.dash-content :global(.back-link) {
			display: none;
		}

		/* Tips live in Account on phones; no footer nudge on every screen. */
		.dash-footer {
			display: none;
		}

		.tab-bar {
			position: fixed;
			inset: auto 0 0 0;
			z-index: var(--z-sticky);
			display: grid;
			grid-template-columns: repeat(4, 1fr);
			height: var(--tab-bar-height);
			padding: 0 env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
			background: color-mix(in oklch, var(--color-surface) 92%, transparent);
			backdrop-filter: blur(12px);
			border-top: 1px solid var(--color-border);
		}

		.tab {
			display: flex;
			flex-direction: column;
			align-items: center;
			justify-content: center;
			gap: 0.15rem;
			min-height: 44px;
			font-size: var(--text-xs);
			font-weight: 600;
			color: var(--color-ink-muted);
			text-decoration: none;
			-webkit-tap-highlight-color: transparent;
		}

		.tab.active {
			color: var(--color-accent);
		}

		.tab:focus-visible {
			outline-offset: -4px;
		}

		.tab-icon {
			width: 1.5rem;
			height: 1.5rem;
			fill: none;
			stroke: currentColor;
			stroke-width: 1.8;
			stroke-linecap: round;
			stroke-linejoin: round;
		}

	}
</style>
