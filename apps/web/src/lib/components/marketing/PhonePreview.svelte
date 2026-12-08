<script lang="ts">
	import LogoMark from '$lib/components/LogoMark.svelte';

	/**
	 * Marketing hero illustration: the daily notification arriving over the
	 * app's report screen. Decorative markup; one label describes it.
	 */
	interface Props {
		reportName?: string;
	}
	let { reportName = 'Main Hall' }: Props = $props();

	const sessions = [
		{ title: 'The Big Show', when: 'Sat 14 Jun, 7:30pm', sold: '412' },
		{ title: 'The Big Show', when: 'Sun 15 Jun, 2:30pm', sold: '388' }
	];
</script>

<div
	class="phone"
	role="img"
	aria-label="Sample phone screen: a Redports notification saying {reportName}, 1,284 sold, £18,420.50 gross, over the app's report screen with live totals and sessions."
>
	<div class="phone-bezel">
		<div class="phone-notch" aria-hidden="true"></div>

		<div class="phone-screen" aria-hidden="true">
			<div class="status-bar">
				<span>9:41</span>
				<span class="status-icons">
					<svg viewBox="0 0 18 12"
						><rect x="0" y="8" width="3" height="4" rx="0.5" /><rect x="5" y="5" width="3" height="7" rx="0.5" /><rect
							x="10"
							y="2"
							width="3"
							height="10"
							rx="0.5"
						/><rect x="15" y="0" width="3" height="12" rx="0.5" /></svg
					>
					<svg viewBox="0 0 26 12" class="battery"
						><rect x="0.5" y="0.5" width="21" height="11" rx="2.5" fill="none" stroke="currentColor" /><rect
							x="2"
							y="2"
							width="16"
							height="8"
							rx="1.5"
						/><rect x="23" y="4" width="2.5" height="4" rx="1" /></svg
					>
				</span>
			</div>

			<div class="notification">
				<span class="notification-icon"><LogoMark decorative /></span>
				<div class="notification-copy">
					<p class="notification-meta"><span>Redports</span><span>now</span></p>
					<p class="notification-title">{reportName}</p>
					<p class="notification-body">1,284 sold · £18,420.50 gross</p>
				</div>
			</div>

			<div class="app">
				<p class="app-back">← Reports</p>
				<p class="app-title">{reportName}</p>
				<p class="app-meta">1 event · 1 venue</p>

				<div class="app-panel">
					<div class="app-stats">
						<div>
							<p class="app-stat-label">Total sold</p>
							<p class="app-stat-value">1,284</p>
						</div>
						<div>
							<p class="app-stat-label">Gross</p>
							<p class="app-stat-value">£18,420.50</p>
						</div>
					</div>
					<p class="app-since"><span>Since yesterday</span> <strong>+46</strong> sold · <strong>+£702.00</strong></p>
					<p class="app-live"><span class="live-dot"></span>Live · just now · GBP</p>
				</div>

				<p class="app-section">Sessions</p>
				<ul class="app-sessions">
					{#each sessions as session (session.when)}
						<li>
							<span class="session-copy">
								<span class="session-title">{session.title}</span>
								<span class="session-when">{session.when}</span>
							</span>
							<span class="session-sold">{session.sold}</span>
						</li>
					{/each}
				</ul>
			</div>

			<div class="phone-bottom">
			<div class="tab-bar">
				<span class="tab active">
					<svg viewBox="0 0 24 24"><path d="M5 4h14v16H5zM9 9h6M9 13h6M9 17h3" /></svg>Reports
				</span>
				<span class="tab"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" /></svg>Add</span>
				<span class="tab"
					><svg viewBox="0 0 24 24"
						><circle cx="12" cy="8" r="3.5" /><path d="M5 20c1-3.5 3.8-5.5 7-5.5s6 2 7 5.5" /></svg
					>Account</span
				>
				<span class="tab"
					><svg viewBox="0 0 24 24"
						><circle cx="12" cy="12" r="8.5" /><path d="M9.6 9.5a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.4M12 16.8v.2" /></svg
					>Help</span
				>
			</div>
			<div class="phone-home"></div>
			</div>
		</div>
	</div>
</div>

<style>
	.phone {
		width: min(300px, 100%);
	}

	.phone-bezel {
		position: relative;
		border-radius: 2.75rem;
		background: #161618;
		padding: 0.625rem;
		box-shadow:
			var(--shadow-overlay),
			inset 0 0 0 1px oklch(100% 0 0 / 0.08);
	}

	.phone-notch {
		position: absolute;
		top: 0.875rem;
		left: 50%;
		transform: translateX(-50%);
		width: 5.5rem;
		height: 1.625rem;
		border-radius: var(--radius-full);
		background: #0a0a0b;
		z-index: 3;
	}

	.phone-screen {
		position: relative;
		display: flex;
		flex-direction: column;
		height: 34rem;
		border-radius: 2.25rem;
		overflow: hidden;
		background: var(--color-bg);
		color: var(--color-ink);
	}

	.phone-screen p {
		margin: 0;
	}

	.status-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 0.55rem 1.4rem 0.25rem;
		font-size: 0.75rem;
		font-weight: 600;
		flex-shrink: 0;
	}

	.status-icons {
		display: flex;
		align-items: center;
		gap: 0.35rem;
	}

	.status-icons svg {
		height: 0.65rem;
		fill: currentColor;
	}

	.status-icons .battery {
		width: 1.35rem;
		height: 0.7rem;
	}

	/* The notification: a solid card, like the system banner. */
	.notification {
		position: absolute;
		z-index: 2;
		top: 2.6rem;
		left: 0.55rem;
		right: 0.55rem;
		display: flex;
		gap: 0.6rem;
		padding: 0.7rem 0.75rem;
		border-radius: 1.1rem;
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		box-shadow: var(--shadow-overlay);
		animation: arrive 600ms var(--ease-out-quart) 400ms both;
	}

	.notification-icon {
		width: 2.1rem;
		height: 2.1rem;
		flex-shrink: 0;
	}

	.notification-icon :global(.logo-mark) {
		width: 100%;
		height: 100%;
	}

	.notification-copy {
		flex: 1;
		min-width: 0;
		line-height: 1.3;
	}

	.notification-meta {
		display: flex;
		justify-content: space-between;
		font-size: 0.6875rem;
		color: var(--color-ink-faint);
	}

	.notification-meta span:first-child {
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.notification-title {
		font-size: 0.8125rem;
		font-weight: 650;
	}

	.notification-body {
		font-size: 0.8125rem;
		color: var(--color-ink-muted);
	}

	@keyframes arrive {
		from {
			opacity: 0;
			transform: translateY(-1.25rem);
		}
		to {
			opacity: 1;
			transform: translateY(0);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.notification {
			animation: none;
		}
	}

	/* The app's report screen, behind the notification. */
	.app {
		flex: 1;
		min-height: 0;
		padding: 4.9rem 0.9rem 0.5rem;
		overflow: hidden;
	}

	.app-back {
		font-size: 0.75rem;
		font-weight: 600;
		color: var(--color-ink-muted);
	}

	.app-title {
		margin-top: 0.4rem !important;
		font-size: 1.2rem;
		font-weight: 650;
		line-height: 1.2;
	}

	.app-meta {
		font-size: 0.6875rem;
		color: var(--color-ink-faint);
	}

	.app-panel {
		margin-top: 0.7rem;
		padding: 0.75rem;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md);
		background: var(--color-surface);
	}

	.app-stats {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.5rem;
	}

	.app-stat-label {
		font-size: 0.6875rem;
		color: var(--color-ink-muted);
	}

	.app-stat-value {
		font-size: 1.2rem;
		font-weight: 650;
		font-variant-numeric: tabular-nums;
		letter-spacing: -0.01em;
	}

	.app-since {
		margin-top: 0.5rem !important;
		font-size: 0.6875rem;
		color: var(--color-ink-muted);
	}

	.app-since span {
		color: var(--color-ink-faint);
	}

	.app-since strong {
		color: var(--color-success);
	}

	.app-live {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		margin-top: 0.4rem !important;
		padding-top: 0.45rem;
		border-top: 1px solid var(--color-border);
		font-size: 0.6875rem;
		color: var(--color-ink-muted);
	}

	.live-dot {
		width: 0.45rem;
		height: 0.45rem;
		border-radius: var(--radius-full);
		background: var(--color-success);
	}

	.app-section {
		margin-top: 0.85rem !important;
		font-size: 0.8125rem;
		font-weight: 650;
	}

	.app-sessions {
		list-style: none;
		margin: 0.4rem 0 0;
		padding: 0;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md);
		background: var(--color-surface);
	}

	.app-sessions li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		padding: 0.5rem 0.65rem;
		font-size: 0.6875rem;
	}

	.app-sessions li + li {
		border-top: 1px solid var(--color-border);
	}

	.session-copy {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}

	.session-title {
		font-weight: 600;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.session-when {
		color: var(--color-ink-faint);
	}

	.session-sold {
		font-weight: 650;
		font-variant-numeric: tabular-nums;
	}

	.phone-bottom {
		flex-shrink: 0;
		border-top: 1px solid var(--color-border);
		background: var(--color-surface);
	}

	.tab-bar {
		display: grid;
		grid-template-columns: repeat(4, 1fr);
		padding: 0.4rem 0.25rem 0;
	}

	.tab {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.1rem;
		font-size: 0.5625rem;
		font-weight: 600;
		color: var(--color-ink-faint);
	}

	.tab.active {
		color: var(--color-accent);
	}

	.tab svg {
		width: 1.1rem;
		height: 1.1rem;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.8;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	.phone-home {
		width: 6.5rem;
		height: 0.3125rem;
		margin: 0.45rem auto 0.45rem;
		border-radius: var(--radius-full);
		background: oklch(21% 0.012 25 / 0.8);
	}

	@media (max-width: 640px) {
		.phone {
			width: min(280px, 100%);
		}

		.phone-screen {
			height: 31rem;
		}
	}
</style>
