<svelte:head>
	<title>Help - Redports</title>
</svelte:head>

<h1>Help</h1>

<section class="panel section-block">
	<h2>Telegram commands</h2>
	<dl class="command-list">
		<div>
			<dt>reports</dt>
			<dd>List your saved reports, or jump straight to it if you only have one.</dd>
		</div>
		<div>
			<dt>status</dt>
			<dd>See how many reports you have.</dd>
		</div>
		<div>
			<dt>menu</dt>
			<dd>Return to the main menu from anywhere.</dd>
		</div>
		<div>
			<dt>help</dt>
			<dd>Show the list of commands from Telegram itself.</dd>
		</div>
	</dl>
</section>

<section class="panel section-block">
	<h2>Troubleshooting</h2>
	<div class="faq">
		<h3>A report shows "Check failed"</h3>
		<p class="prose">
			This usually means the Red61 username or password changed, or the shareable link expired. Delete the
			report and add it again with the current credentials.
		</p>
	</div>
	<div class="faq">
		<h3>I'm not receiving my daily update</h3>
		<p class="prose">
			Open the report and check <strong>Updates</strong>: app notifications or Telegram must be on, daily updates
			on, and the timezone where you are. Notifications also need to be turned on for this device, and Telegram
			needs to be connected. If the report is set to <strong>Only when sales change</strong> and nothing sold,
			there's nothing to send. The app always shows live figures.
		</p>
	</div>
	<div class="faq">
		<h3>I need to change my Telegram account</h3>
		<p class="prose">
			Go to <a href="/dashboard/account#telegram">Account</a> and choose <strong>Disconnect or change account</strong> under
			Telegram, then connect the new account. Your reports keep their Telegram setting, so updates resume once
			you reconnect.
		</p>
	</div>
</section>

<section class="panel">
	<h2>Still stuck?</h2>
	<p class="prose">Email <a href="mailto:support@redports.app">support@redports.app</a> and we'll get back to you.</p>
</section>

<style>
	h1 {
		font-size: var(--text-2xl);
		margin-bottom: var(--space-8);
	}

	.section-block {
		margin-bottom: var(--space-6);
	}

	h2 {
		font-size: var(--text-lg);
		margin-bottom: var(--space-5);
	}

	.command-list {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		margin: 0;
	}

	.command-list dt {
		font-family: var(--font-mono);
		font-weight: 700;
		font-size: var(--text-sm);
		color: var(--color-accent);
	}

	.command-list dd {
		margin: var(--space-1) 0 0;
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}

	.faq {
		margin-bottom: var(--space-5);
	}

	.faq:last-child {
		margin-bottom: 0;
	}

	.faq h3 {
		font-size: var(--text-sm);
		margin-bottom: var(--space-2);
	}

	.faq p {
		color: var(--color-ink-muted);
		font-size: var(--text-sm);
	}
</style>
