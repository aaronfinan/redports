<script lang="ts">
	import type { Snippet } from 'svelte';
	import BrandWordmark from '$lib/components/BrandWordmark.svelte';
	import TehoProductCredit from '$lib/components/TehoProductCredit.svelte';
	import { PUBLIC_REPO_URL } from '$lib/constants/github';
	import type { LayoutData } from './$types';

	let { data, children }: { data: LayoutData; children: Snippet } = $props();
	let menuOpen = $state(false);

	function closeMenu() {
		menuOpen = false;
	}

	function toggleMenu() {
		menuOpen = !menuOpen;
	}

	$effect(() => {
		if (typeof document === 'undefined') return;
		document.body.style.overflow = menuOpen ? 'hidden' : '';
		return () => {
			document.body.style.overflow = '';
		};
	});
</script>

<div class="shell">
	<header class="app-header">
		<div class="container app-header-inner">
			<BrandWordmark />

			<button
				class="menu-toggle"
				type="button"
				aria-expanded={menuOpen}
				aria-controls="site-nav"
				onclick={toggleMenu}
			>
				<span class="visually-hidden">{menuOpen ? 'Close menu' : 'Open menu'}</span>
				<svg class="menu-icon" viewBox="0 0 24 24" aria-hidden="true">
					{#if menuOpen}
						<path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
					{:else}
						<path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
					{/if}
				</svg>
			</button>

			{#if menuOpen}
				<button class="nav-backdrop" type="button" aria-label="Close menu" onclick={closeMenu}></button>
			{/if}

			<nav id="site-nav" class="cluster site-nav" class:open={menuOpen} aria-label="Primary">
				<a href="/#how-it-works" onclick={closeMenu}>How it works</a>
				<a href="/#free" onclick={closeMenu}>It's free</a>
				<a href="/privacy" onclick={closeMenu}>Privacy</a>
				{#if data.isAuthenticated}
					<a href="/dashboard" class="btn btn-primary btn-sm" onclick={closeMenu}>Dashboard</a>
				{:else}
					<a href="/login" class="nav-link-quiet" onclick={closeMenu}>Log in</a>
					<a href="/signup" class="btn btn-primary btn-sm" onclick={closeMenu}>Get started</a>
				{/if}
			</nav>
		</div>
	</header>

	<main>
		{@render children()}
	</main>

	<footer class="site-footer">
		<div class="container site-footer-inner">
			<div class="footer-primary cluster">
				<p class="footer-copy">© {new Date().getFullYear()} Redports. Red61 sales reports on your phone.</p>
				<div class="cluster footer-links">
					<a href="/privacy">Privacy</a>
					<a href="mailto:support@redports.app">Support</a>
					<a href={PUBLIC_REPO_URL} rel="noopener">GitHub</a>
				</div>
			</div>
			<TehoProductCredit variant="footer" />
		</div>
	</footer>
</div>

<style>
	.shell {
		display: flex;
		flex-direction: column;
		min-height: 100dvh;
	}

	.site-nav {
		gap: var(--space-6);
		font-size: var(--text-sm);
		font-weight: 500;
	}

	.site-nav a:not(.btn) {
		text-decoration: none;
		color: var(--color-ink-muted);
		transition: color var(--duration-fast) var(--ease-out-quart);
	}

	.site-nav a:not(.btn):hover {
		color: var(--color-ink);
	}

	.nav-link-quiet {
		color: var(--color-ink-muted);
	}

	main {
		flex: 1;
	}

	.site-footer {
		border-top: 1px solid var(--color-border);
		padding-block: var(--space-8);
	}

	.site-footer-inner {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}

	.footer-primary {
		justify-content: space-between;
		gap: var(--space-4);
	}

	.footer-copy {
		font-size: var(--text-sm);
		color: var(--color-ink-faint);
	}

	.footer-links {
		gap: var(--space-5);
		font-size: var(--text-sm);
	}

	.footer-links a {
		text-decoration: none;
		color: var(--color-ink-muted);
	}

	.footer-links a:hover {
		color: var(--color-ink);
	}

	@media (max-width: 860px) {
		.site-nav {
			position: fixed;
			top: 0;
			left: 0;
			z-index: var(--z-modal);
			width: min(18rem, 88vw);
			height: 100dvh;
			flex-direction: column;
			align-items: stretch;
			gap: var(--space-2);
			padding: calc(var(--space-16) + var(--space-2)) var(--space-5) var(--space-6);
			background: var(--color-surface);
			border-right: 1px solid var(--color-border);
			box-shadow: var(--shadow-overlay);
			transform: translateX(-105%);
			transition: transform var(--duration-base) var(--ease-out-quart);
			overflow-y: auto;
			overscroll-behavior: contain;
		}

		.site-nav.open {
			transform: translateX(0);
		}

		.site-nav a:not(.btn) {
			padding: var(--space-3) var(--space-2);
		}

		.site-nav .btn {
			margin-top: var(--space-2);
		}

		.footer-primary {
			flex-direction: column;
			align-items: flex-start;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.site-nav {
			transition: none;
		}
	}
</style>
