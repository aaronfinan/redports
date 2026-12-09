<script lang="ts">
	import { enhance } from '$app/forms';
	import { tick } from 'svelte';
	import { SUPPORT_EMAIL } from '@redports/core';
	import SignOutButton from '$lib/components/SignOutButton.svelte';
	import { passkeysSupported, runPasskeyCeremony } from '$lib/client/passkey';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	type Method = 'totp' | 'passkey' | 'backup';

	// svelte-ignore state_referenced_locally
	let method = $state<Method>(data.hasTotp ? 'totp' : data.hasPasskey ? 'passkey' : 'backup');
	let submitting = $state(false);
	let passkeyMessage = $state('');
	// Known only in the browser; assumed until hydration so the button doesn't flicker.
	let supported = $state(true);
	$effect(() => {
		supported = passkeysSupported();
	});

	// The signed passkey challenge goes to ?/passkeyVerify through this form.
	let verifyForm = $state<HTMLFormElement>();
	let pending = $state({ factorId: '', challengeId: '', credential: '' });

	$effect.pre(() => {
		if (form && 'backupError' in form && form.backupError) method = 'backup';
	});

	const error = $derived(
		form && 'error' in form && method === 'totp'
			? form.error
			: form && 'passkeyError' in form && method === 'passkey'
				? form.passkeyError
				: form && 'backupError' in form && method === 'backup'
					? form.backupError
					: ''
	);

	function choose(next: Method) {
		method = next;
		passkeyMessage = '';
	}

	const submit = () => {
		submitting = true;
		passkeyMessage = '';
		return async ({ update }: { update: () => Promise<void> }) => {
			submitting = false;
			await update();
		};
	};

	const startPasskey = () => {
		submitting = true;
		passkeyMessage = '';
		return async ({
			result,
			update
		}: {
			result: import('$app/forms').ActionResult;
			update: () => Promise<void>;
		}) => {
			const request =
				result.type === 'success' ? (result.data?.passkeyRequest as
					| { factorId: string; challengeId: string; publicKey: Record<string, unknown> }
					| undefined) : undefined;
			if (!request) {
				submitting = false;
				await update();
				return;
			}
			const outcome = await runPasskeyCeremony('request', request.publicKey);
			if (!outcome.ok) {
				submitting = false;
				passkeyMessage = outcome.cancelled ? 'Passkey check cancelled.' : 'Passkey not accepted. Try again.';
				return;
			}
			pending = { factorId: request.factorId, challengeId: request.challengeId, credential: outcome.credential };
			await tick();
			verifyForm?.requestSubmit();
		};
	};
</script>

<svelte:head>
	<title>Two-factor sign-in - Redports</title>
</svelte:head>

{#if method === 'totp'}
	<h1>Enter code</h1>
	<p class="lede">The 6-digit code from the authenticator app.</p>
{:else if method === 'passkey'}
	<h1>Use a passkey</h1>
	<p class="lede">The passkey added to this account.</p>
{:else}
	<h1>Use a backup code</h1>
	<p class="lede">
		One of the 10 codes saved when two-factor sign-in was set up. Using one turns two-factor sign-in off,
		ready to set up again.
	</p>
{/if}

{#if error}
	<div class="callout callout-danger" role="alert">{error}</div>
{/if}
{#if passkeyMessage && method === 'passkey'}
	<div class="callout callout-danger" role="alert">{passkeyMessage}</div>
{/if}

{#if method === 'totp'}
	<form method="POST" use:enhance={submit} class="stack form-stack">
		<input type="hidden" name="redirectTo" value={data.redirectTo} />
		<div class="field">
			<label class="field-label" for="code">Code</label>
			<input
				class="input code-input"
				id="code"
				name="code"
				type="text"
				inputmode="numeric"
				autocomplete="one-time-code"
				pattern="[0-9 ]*"
				maxlength="7"
				required
			/>
		</div>

		<button class="btn btn-primary btn-block" type="submit" disabled={submitting}>
			{submitting ? 'Checking…' : 'Continue'}
		</button>
	</form>
{:else if method === 'passkey'}
	<form method="POST" action="?/passkeyChallenge" use:enhance={startPasskey} class="stack form-stack">
		<input type="hidden" name="redirectTo" value={data.redirectTo} />
		<button class="btn btn-primary btn-block" type="submit" disabled={submitting || !supported}>
			{submitting ? 'Checking…' : 'Use passkey'}
		</button>
		{#if !supported}
			<p class="help-inline">This browser can't use passkeys.</p>
		{/if}
	</form>
	<form method="POST" action="?/passkeyVerify" bind:this={verifyForm} use:enhance={submit} hidden>
		<input type="hidden" name="redirectTo" value={data.redirectTo} />
		<input type="hidden" name="factorId" value={pending.factorId} />
		<input type="hidden" name="challengeId" value={pending.challengeId} />
		<input type="hidden" name="credential" value={pending.credential} />
	</form>
{:else}
	<form method="POST" action="?/backupCode" use:enhance={submit} class="stack form-stack">
		<input type="hidden" name="redirectTo" value={data.redirectTo} />
		<div class="field">
			<label class="field-label" for="backup-code">Backup code</label>
			<input
				class="input code-input"
				id="backup-code"
				name="backupCode"
				type="text"
				autocomplete="off"
				autocapitalize="none"
				spellcheck="false"
				maxlength="20"
				required
			/>
		</div>

		<button class="btn btn-primary btn-block" type="submit" disabled={submitting}>
			{submitting ? 'Checking…' : 'Continue'}
		</button>
	</form>
{/if}

<div class="other-methods">
	{#if method !== 'totp' && data.hasTotp}
		<button class="btn btn-ghost btn-block" type="button" onclick={() => choose('totp')}>
			Use the authenticator app
		</button>
	{/if}
	{#if method !== 'passkey' && data.hasPasskey}
		<button class="btn btn-ghost btn-block" type="button" onclick={() => choose('passkey')}>Use a passkey</button>
	{/if}
	{#if method !== 'backup'}
		<button class="btn btn-ghost btn-block" type="button" onclick={() => choose('backup')}>
			Use a backup code instead
		</button>
	{/if}
</div>

<p class="help">
	No backup codes? Email <a href="mailto:{SUPPORT_EMAIL}">{SUPPORT_EMAIL}</a>.
</p>

<div class="logout">
	<SignOutButton userId={data.userId} />
</div>

<style>
	h1 {
		font-size: var(--text-xl);
		margin-bottom: var(--space-2);
	}

	.lede {
		color: var(--color-ink-muted);
		font-size: var(--text-sm);
		margin-bottom: var(--space-6);
		text-wrap: pretty;
	}

	.form-stack {
		gap: var(--space-5);
	}

	.code-input {
		font-variant-numeric: tabular-nums;
		letter-spacing: 0.2em;
	}

	.help-inline {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}

	.other-methods {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		margin-top: var(--space-4);
	}

	.help {
		margin-top: var(--space-6);
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
		text-align: center;
	}

	.help a {
		color: var(--color-accent);
		font-weight: 600;
	}

	.logout {
		margin-top: var(--space-4);
	}
</style>
