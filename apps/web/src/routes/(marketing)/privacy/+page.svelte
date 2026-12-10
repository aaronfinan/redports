<script lang="ts">
	import { page } from '$app/state';
	const updated = '8 December 2026';
</script>

<svelte:head>
	<title>Privacy - Redports</title>
	<meta
		name="description"
		content="What Redports keeps, what it doesn't, and how to remove it. Your Red61 figures are fresh each time and not stored on Redports servers."
	/>
</svelte:head>

<article class="container privacy">
	<header class="privacy-head">
		<h1>Privacy</h1>
		<p class="privacy-updated">Last updated {updated}</p>
		<p class="privacy-lead">
			Redports doesn't store your sales figures. Each time you open the app, or your daily update is due, they are fetched fresh from Red61, sent to you, and discarded.
		</p>
		<p class="privacy-note">
			That means Redports servers do read your figures for the few seconds it takes to fetch and send them. They just don't keep them.
		</p>
	</header>

	<nav class="privacy-toc" aria-label="On this page">
		<ul role="list">
			<li><a href="#what-we-keep">What is kept</a></li>
			<li><a href="#what-we-dont">What isn't</a></li>
			<li><a href="#notifications">Notifications and lock screens</a></li>
			<li><a href="#telegram">Telegram</a></li>
			<li><a href="#device">History on the device</a></li>
			<li><a href="#backups">Backups and logs</a></li>
			<li><a href="#others">Other services used</a></li>
			<li><a href="#your-choices">Removing data</a></li>
		</ul>
	</nav>

	<section id="what-we-keep" class="privacy-section" aria-labelledby="what-we-keep-title">
		<h2 id="what-we-keep-title">What is kept</h2>
		<dl class="keep-list">
			<div>
				<dt>Account</dt>
				<dd>
					Email address.{#if page.data.tipsEnabled}
						Tips: Stripe customer ID, tip amounts and dates, and whether a monthly tip is active.{/if}
				</dd>
			</div>
			<div>
				<dt>Each report's connection</dt>
				<dd>
					Its name, the Red61 shareable link, the shareable links custom username and password. The password is encrypted, and the key to decrypt it is held separately from the database.
				</dd>
			</div>
			<div>
				<dt>Report details (not sales)</dt>
				<dd>The number of events and venues, and the currency.</dd>
			</div>
			<div>
				<dt>Scheduling</dt>
				<dd>
					When each report was last checked and last sent, the daily send time and time zone, where updates go, and the last Red61 error, if any. Red61's error text contains no figures.
				</dd>
			</div>
			<div>
				<dt>"Only when sales change" reports</dt>
				<dd>
					A fingerprint of the figures last sent: a scrambled code made with a secret key. It can't be turned back into figures. It only shows whether anything changed, so Redports knows whether to send. "Every day" reports store nothing like this. Reports created before December 2026 start on "Only when sales change"; switch a report to "Every day" on its page, under Updates, and its fingerprint is deleted.
				</dd>
			</div>
			<div>
				<dt>Shared reports</dt>
				<dd>
					Who each report is shared with, since when, and each person's own daily update settings and send times, as listed above for reports. An invitation to someone without an account keeps their email address for 30 days, or until they sign up. Whether they open the report isn't recorded.
				</dd>
			</div>
			<div>
				<dt>Notification devices</dt>
				<dd>
					For each phone or computer with notifications on: the address its browser provides for sending notifications, its encryption keys, a label like "iPhone · Safari", and the sign-in it belongs to, so notifications stop on log out.
				</dd>
			</div>
			<div>
				<dt>Telegram, if linked</dt>
				<dd>Telegram chat ID, user ID and username.</dd>
			</div>
			<div>
				<dt>A message log</dt>
				<dd>
					That a message was sent or received, when, and on which channel. No figures, and not the text typed to the bot.
				</dd>
			</div>
		</dl>
	</section>

	<section id="what-we-dont" class="privacy-section" aria-labelledby="what-we-dont-title">
		<h2 id="what-we-dont-title">What isn't kept</h2>
		<ul class="plain-list">
			<li>Ticket counts, gross amounts or per-performance breakdowns, on any server, for any channel.</li>
			<li>The text of notifications or Telegram messages sent.</li>
			<li>Anything typed to the Telegram bot.</li>
			{#if page.data.tipsEnabled}
				<li>Card details. Stripe handles those; Redports never sees them.</li>
			{/if}
		</ul>
	</section>

	<section id="notifications" class="privacy-section" aria-labelledby="notifications-title">
		<h2 id="notifications-title">Notifications and lock screens</h2>
		<p>
			By default, the daily notification shows tickets sold and the gross amount, and it can appear on the lock
			screen. To hide either or both, go to <strong>Account → Notifications → What notifications show</strong>. Hidden
			figures still reach the app on the device, so history stays complete. The same setting applies to Telegram
			messages.
		</p>
		<p>
			Notifications are encrypted for each device before they leave Redports servers. Apple, Google or Mozilla deliver them but can't read them.
		</p>
	</section>

	<section id="telegram" class="privacy-section" aria-labelledby="telegram-title">
		<h2 id="telegram-title">Telegram</h2>
		<p>
			Telegram is optional and chosen per report. Bot chats aren't end-to-end encrypted, so Telegram can read them, and Telegram keeps its own copy of every message in the chat history until it's deleted. Redports doesn't keep a copy.
		</p>
	</section>

	<section id="device" class="privacy-section" aria-labelledby="device-title">
		<h2 id="device-title">History on the device</h2>
		<p>
			The app saves history on the phone or computer, not on Redports servers: the latest 30 full breakdowns for each report, and daily totals for up to 3 years. Anyone who can use the device while signed in can see it.
		</p>
		<p>To remove it:</p>
		<ul class="plain-list">
			<li>To clear it, tick <strong>Also remove sales history from this device</strong> when logging out.</li>
			<li>Deleting a report removes its history from the device you delete it on.</li>
			<li>Removing the app, or clearing this site's data in your browser settings, deletes it all.</li>
		</ul>
		<p>
			If someone else used Redports on the same device, the app offers to remove their history at the next sign-in.
		</p>
	</section>

	<section id="backups" class="privacy-section" aria-labelledby="backups-title">
		<h2 id="backups-title">Backups and logs</h2>
		<p>
			The Redports database is hosted by Supabase. Its daily backups are kept for 7 days, and point-in-time recovery data, where it's switched on, for its retention period. Deleted data stays in those copies until they expire. Before December 2026, Redports kept the latest copy of each report and the text of the messages it sent. That has been deleted, and the last backups holding it expire on their own schedule.
		</p>
		<p>
			Supabase and Cloudflare keep server logs for a limited time (days, not months) to keep the service running and secure. No figures, passwords or message text are written to them.
		</p>
	</section>

	<section id="others" class="privacy-section" aria-labelledby="others-title">
		<h2 id="others-title">Other services used</h2>
		<dl class="keep-list">
			<div>
				<dt>Supabase</dt>
				<dd>Hosts the database and handles sign-in.</dd>
			</div>
			<div>
				<dt>Cloudflare</dt>
				<dd>
					Runs the app and the daily sends, sends sign-in, password-reset and share emails (Cloudflare Email Service), and checks sign-up and reset forms for bots (Turnstile).
				</dd>
			</div>
			{#if page.data.tipsEnabled}
			<div>
				<dt>Stripe</dt>
				<dd>
					Takes tips. Stripe holds payment details and the records it needs for tax and accounting. Redports keeps the amounts and dates.
				</dd>
			</div>
			{/if}
			<div>
				<dt>Red61</dt>
				<dd>Where the figures come from. Redports signs in with the shareable link's login details, only to fetch the report.</dd>
			</div>
		</dl>
	</section>

	<section id="your-choices" class="privacy-section" aria-labelledby="your-choices-title">
		<h2 id="your-choices-title">Removing data</h2>
		<ul class="plain-list">
			<li>Delete a report from its page: its link and login details are deleted with it.</li>
			<li>Disconnect Telegram in Account → Telegram. Then delete the chat in Telegram to remove Telegram's copy.</li>
			<li>Remove a device from Account → Notifications → Devices.</li>
			<li>
				To delete an account, email <a href="mailto:support@redports.app">support@redports.app</a>.{#if page.data.tipsEnabled}
					Tip records stay for accounting, but are no longer linked to the account.{/if}
			</li>
		</ul>
		<p>
			Questions about privacy: <a href="mailto:support@redports.app">support@redports.app</a>.
		</p>
	</section>
</article>

<style>
	.privacy {
		max-width: 44rem;
		padding-block: var(--space-12) var(--space-20);
	}

	.privacy-head h1 {
		font-size: var(--text-3xl);
	}

	.privacy-updated {
		margin-top: var(--space-2);
		font-size: var(--text-sm);
		color: var(--color-ink-faint);
	}

	.privacy-lead {
		margin-top: var(--space-6);
		font-size: var(--text-md);
		font-weight: 600;
		text-wrap: pretty;
	}

	.privacy-note {
		margin-top: var(--space-3);
		color: var(--color-ink-muted);
	}

	.privacy-toc {
		margin-top: var(--space-8);
		padding: var(--space-4) var(--space-5);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
		background: var(--color-surface);
	}

	.privacy-toc ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: var(--space-1);
	}

	.privacy-toc a {
		display: block;
		padding-block: var(--space-2);
		color: var(--color-ink-muted);
		font-size: var(--text-sm);
		font-weight: 500;
		text-decoration: none;
	}

	.privacy-toc a:hover {
		color: var(--color-ink);
	}

	@media (min-width: 640px) {
		.privacy-toc ul {
			grid-template-columns: 1fr 1fr;
			column-gap: var(--space-6);
		}
	}

	.privacy-section {
		margin-top: var(--space-12);
		scroll-margin-top: var(--space-16);
	}

	.privacy-section h2 {
		font-size: var(--text-xl);
		margin-bottom: var(--space-4);
	}

	.privacy-section p {
		color: var(--color-ink-muted);
		max-width: 65ch;
		text-wrap: pretty;
	}

	.privacy-section p + p,
	.privacy-section p + ul,
	.privacy-section ul + p {
		margin-top: var(--space-3);
	}

	.privacy-section a {
		color: var(--color-accent);
		font-weight: 600;
	}

	.keep-list {
		margin: 0;
		display: grid;
		gap: var(--space-5);
	}

	.keep-list dt {
		font-weight: 650;
	}

	.keep-list dd {
		margin: var(--space-1) 0 0;
		color: var(--color-ink-muted);
		max-width: 65ch;
	}

	.plain-list {
		margin: 0;
		padding-left: var(--space-5);
		display: grid;
		gap: var(--space-2);
		color: var(--color-ink-muted);
		max-width: 65ch;
	}

	.plain-list strong,
	.privacy-section p strong {
		color: var(--color-ink);
	}
</style>
