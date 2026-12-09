<script lang="ts">
	import { enhance } from '$app/forms';
	import type { ActionResult } from '$app/forms';
	import { tick } from 'svelte';
	import { passkeysSupported, runPasskeyCeremony } from '$lib/client/passkey';

	/**
	 * Account → Passkeys: sign in with a passkey instead of the password.
	 * All Supabase calls happen in the account page's server actions; the
	 * browser prompt runs here with the options ?/passkeyStart returns, and
	 * the new credential goes to ?/passkeyFinish.
	 */
	type Passkey = { id: string; name: string; createdAt: string; lastUsedAt: string | null };
	type PasskeyCreate = { challengeId: string; publicKey: Record<string, unknown> };

	let {
		passkeys,
		twoFactorOn = false,
		error,
		notice
	}: {
		/** null when the list couldn't be read. */
		passkeys: Passkey[] | null;
		/** With two-factor sign-in on, the code is still asked for after a passkey. */
		twoFactorOn?: boolean;
		error?: string;
		notice?: string;
	} = $props();

	let busy = $state(false);
	let message = $state('');
	// Known only in the browser; assumed until hydration so the button doesn't flicker.
	let supported = $state(true);
	let finishForm = $state<HTMLFormElement>();
	let pending = $state({ challengeId: '', credential: '' });

	$effect(() => {
		supported = passkeysSupported();
	});

	function formatDate(value: string): string {
		return new Date(value).toLocaleDateString(undefined, { dateStyle: 'medium' });
	}

	const submit = () => {
		busy = true;
		message = '';
		return async ({ update }: { update: (options?: { reset?: boolean }) => Promise<void> }) => {
			busy = false;
			await update();
		};
	};

	const start = () => {
		busy = true;
		message = '';
		return async ({ result, update }: { result: ActionResult; update: (options?: { reset?: boolean }) => Promise<void> }) => {
			const create =
				result.type === 'success' ? (result.data?.passkeyCreate as PasskeyCreate | undefined) : undefined;
			if (!create) {
				busy = false;
				await update({ reset: false });
				return;
			}
			const outcome = await runPasskeyCeremony('create', create.publicKey);
			if (!outcome.ok) {
				busy = false;
				message = outcome.cancelled ? 'Passkey not added.' : "Passkey not added. This device couldn't make one.";
				return;
			}
			pending = { challengeId: create.challengeId, credential: outcome.credential };
			await tick();
			finishForm?.requestSubmit();
		};
	};
</script>

<div class="passkeys">
	{#if notice}
		<div class="callout callout-success" role="status">{notice}</div>
	{/if}
	{#if error}
		<div class="callout callout-danger" role="alert">{error}</div>
	{:else if message}
		<div class="callout callout-danger" role="alert">{message}</div>
	{/if}

	<p class="sub-hint">
		Log in with a fingerprint, face or device PIN instead of the password.{twoFactorOn
			? ' The authenticator code is still asked for.'
			: ''}
	</p>

	{#if passkeys === null}
		<p class="sub-hint">Passkeys couldn't be loaded. Reload to try again.</p>
	{:else if passkeys.length > 0}
		<ul class="pk-list">
			{#each passkeys as passkey (passkey.id)}
				<li class="pk-row">
					<span>
						<strong>{passkey.name}</strong> · added {formatDate(passkey.createdAt)}{passkey.lastUsedAt
							? ` · last used ${formatDate(passkey.lastUsedAt)}`
							: ''}
					</span>
					<form method="POST" action="?/removePasskey" use:enhance={submit}>
						<input type="hidden" name="passkeyId" value={passkey.id} />
						<button class="btn btn-secondary" type="submit" disabled={busy} aria-label="Remove passkey {passkey.name}">
							Remove
						</button>
					</form>
				</li>
			{/each}
		</ul>
	{/if}

	{#if passkeys !== null}
		{#if supported}
			<form method="POST" action="?/passkeyStart" use:enhance={start}>
				<button class="btn btn-secondary" type="submit" disabled={busy}>{busy ? 'Waiting…' : 'Add passkey'}</button>
			</form>
			<form method="POST" action="?/passkeyFinish" bind:this={finishForm} use:enhance={submit} hidden>
				<input type="hidden" name="challengeId" value={pending.challengeId} />
				<input type="hidden" name="credential" value={pending.credential} />
			</form>
		{:else}
			<p class="sub-hint">This browser can't add passkeys.</p>
		{/if}
	{/if}
</div>

<style>
	.passkeys {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		align-items: flex-start;
	}

	.passkeys .callout {
		align-self: stretch;
	}

	.sub-hint {
		margin: 0;
		max-width: 62ch;
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}

	.pk-list {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		margin: 0;
		padding: 0;
		list-style: none;
		align-self: stretch;
	}

	.pk-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-3);
		font-size: var(--text-sm);
	}
</style>
