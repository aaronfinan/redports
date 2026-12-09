<script lang="ts">
	import { enhance } from '$app/forms';
	import QRCode from 'qrcode';
	import BackupCodes from '$lib/components/BackupCodes.svelte';

	/**
	 * Account → Two-factor sign-in: an authenticator app (TOTP) and backup
	 * codes. All Supabase calls happen in the account page's server actions;
	 * this only shows the steps. The QR code is drawn here from the otpauth
	 * URI the enrol action returns. (Passkeys sign in instead of the
	 * password, not as a second step: see PasskeySettings.)
	 */
	type Enrolment = { factorId: string; uri: string; secret: string };
	type Factor = { id: string; created_at: string };

	let {
		totpFactors,
		backupCodesLeft = null,
		required = false,
		reset = false,
		enroll,
		backupCodes,
		error,
		notice
	}: {
		totpFactors: Factor[];
		/** Unused backup codes, or null when two-factor sign-in is off (or the count failed). */
		backupCodesLeft?: number | null;
		/** Sent here by an admin page that needs two-factor sign-in. */
		required?: boolean;
		/** Sent here after a backup code turned two-factor sign-in off. */
		reset?: boolean;
		enroll?: Enrolment;
		/** A new set, from turning it on or Make new backup codes. Shown once. */
		backupCodes?: string[];
		error?: string;
		/** A one-line confirmation from the last action. */
		notice?: string;
	} = $props();

	const isOn = $derived(totpFactors.length > 0);
	const onSince = $derived(totpFactors.map((factor) => factor.created_at).sort()[0] ?? null);

	// Kept after a wrong code, when `enroll` (the action result) is replaced.
	let enrolment = $state<Enrolment | null>(null);
	let qr = $state('');
	let busy = $state(false);
	$effect.pre(() => {
		if (enroll) enrolment = enroll;
		if (totpFactors.length > 0) enrolment = null;
	});

	$effect(() => {
		const uri = enrolment?.uri;
		qr = '';
		if (!uri) return;
		QRCode.toDataURL(uri, { width: 192, margin: 1, color: { dark: '#1f1a19', light: '#ffffff' } })
			.then((value) => {
				if (enrolment?.uri === uri) qr = value;
			})
			.catch(() => (qr = ''));
	});

	function formatDate(value: string): string {
		return new Date(value).toLocaleDateString(undefined, { dateStyle: 'medium' });
	}

	const submit = () => {
		busy = true;
		return async ({ update }: { update: (options?: { reset?: boolean }) => Promise<void> }) => {
			busy = false;
			await update();
		};
	};

</script>

<div class="two-factor">
	{#if required && !isOn}
		<div class="callout callout-warning" role="status">Admin pages need two-factor sign-in. Set it up below.</div>
	{/if}
	{#if reset && !isOn}
		<div class="callout callout-warning" role="status">
			Backup code used, so two-factor sign-in is now off. Set it up again below.
		</div>
	{/if}
	{#if notice}
		<div class="callout callout-success" role="status">{notice}</div>
	{/if}
	{#if error}
		<div class="callout callout-danger" role="alert">{error}</div>
	{/if}

	{#if isOn && onSince}
		<p class="tf-state"><span class="on-dot" aria-hidden="true"></span>On since {formatDate(onSince)}</p>
	{:else}
		<p class="sub-hint">
			Asks for a second step at each sign-in, as well as the password: a code from an authenticator
			app.
		</p>
	{/if}

	{#if backupCodes?.length}
		<BackupCodes codes={backupCodes} />
	{/if}

	<h4 class="tf-heading">Authenticator app</h4>
	{#if totpFactors.length > 0}
		{#each totpFactors as factor (factor.id)}
			<div class="tf-row">
				<span>Added {formatDate(factor.created_at)}</span>
				<form method="POST" action="?/removeTotp" use:enhance={submit}>
					<input type="hidden" name="factorId" value={factor.id} />
					<button class="btn btn-secondary" type="submit" disabled={busy}>Remove</button>
				</form>
			</div>
		{/each}
	{:else if enrolment}
		<ol class="tf-steps">
			<li>
				Scan with an authenticator app, or <a href={enrolment.uri}>open it in the app</a>.
				{#if qr}
					<img src={qr} alt="QR code for adding Redports to an authenticator app" width="192" height="192" />
				{/if}
				<span class="tf-key">Key: <code>{enrolment.secret}</code></span>
			</li>
			<li>Enter the 6-digit code it shows.</li>
		</ol>
		<form method="POST" action="?/verifyTotp" class="tf-verify" use:enhance={submit}>
			<input type="hidden" name="factorId" value={enrolment.factorId} />
			<div class="field">
				<label class="field-label" for="totp-code">Code</label>
				<input
					class="input tf-code"
					id="totp-code"
					name="code"
					type="text"
					inputmode="numeric"
					autocomplete="one-time-code"
					pattern="[0-9 ]*"
					maxlength="7"
					required
				/>
			</div>
			<div class="tf-actions">
				<button class="btn btn-primary" type="submit" disabled={busy}>
					{busy ? 'Checking…' : 'Turn on'}
				</button>
				<button class="btn btn-ghost" type="button" disabled={busy} onclick={() => (enrolment = null)}>Cancel</button>
			</div>
		</form>
	{:else}
		<form method="POST" action="?/enrollTotp" use:enhance={submit}>
			<button class="btn btn-secondary" type="submit" disabled={busy}>Set up authenticator app</button>
		</form>
	{/if}

	{#if isOn}
		<h4 class="tf-heading">Backup codes</h4>
		{#if backupCodesLeft !== null}
			<p class="sub-hint">
				{backupCodesLeft === 0 ? 'None left.' : `${backupCodesLeft} left.`} For signing in without the app.
			</p>
		{/if}
		<form method="POST" action="?/regenerateBackupCodes" use:enhance={submit}>
			<button class="btn btn-secondary" type="submit" disabled={busy}>Make new backup codes</button>
		</form>
		<p class="sub-hint">Replaces the old ones.</p>
	{/if}
</div>

<style>
	.two-factor {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		align-items: flex-start;
	}

	.two-factor .callout {
		align-self: stretch;
	}

	.tf-state {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		margin: 0;
		font-weight: 600;
	}

	.on-dot {
		width: 0.5rem;
		height: 0.5rem;
		flex: none;
		border-radius: var(--radius-full);
		background: var(--color-success);
	}

	.tf-heading {
		margin: var(--space-3) 0 0;
		font-size: var(--text-sm);
		font-weight: 600;
	}

	.sub-hint {
		margin: 0;
		max-width: 62ch;
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}


	.tf-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-3);
		font-size: var(--text-sm);
	}

	.tf-steps {
		margin: 0;
		padding-left: var(--space-5);
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		font-size: var(--text-sm);
	}

	.tf-steps a {
		color: var(--color-accent);
		font-weight: 600;
	}

	.tf-steps img {
		display: block;
		width: 192px;
		height: 192px;
		margin: var(--space-2) 0;
		padding: var(--space-2);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md);
		background: #fff;
	}

	.tf-key {
		display: block;
		color: var(--color-ink-muted);
	}

	.tf-key code {
		word-break: break-all;
		font-size: var(--text-xs);
	}

	.tf-verify {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}

	.tf-code {
		max-width: 10rem;
		font-variant-numeric: tabular-nums;
		letter-spacing: 0.2em;
	}

	.tf-actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-3);
	}

	.tf-actions .btn {
		min-height: 44px;
	}
</style>
