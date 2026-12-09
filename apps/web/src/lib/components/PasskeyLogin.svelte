<script lang="ts">
	import { enhance } from '$app/forms';
	import type { ActionResult, SubmitFunction } from '$app/forms';
	import { tick } from 'svelte';
	import { passkeysSupported, runPasskeyCeremony } from '$lib/client/passkey';
	import type { Captcha } from '$lib/turnstile.svelte';

	/**
	 * Log in → Log in with a passkey. ?/passkeyStart (with the Turnstile
	 * token) returns the options; the browser prompt runs here; the signed
	 * challenge goes to ?/passkeyVerify, which saves the session.
	 */
	type PasskeyRequest = { challengeId: string; publicKey: Record<string, unknown> };

	let { captcha, redirectTo, error }: { captcha: Captcha; redirectTo: string; error?: string } = $props();

	let busy = $state(false);
	let message = $state('');
	let supported = $state(false);
	let verifyForm = $state<HTMLFormElement>();
	let pending = $state({ challengeId: '', credential: '' });

	$effect(() => {
		supported = passkeysSupported();
	});

	const start: SubmitFunction = async ({ formData, cancel }) => {
		busy = true;
		message = '';
		const token = await captcha.tokenForSubmit();
		if (token === null) {
			busy = false;
			cancel();
			return;
		}
		if (token) formData.set('captchaToken', token);
		return async ({ result, update }: { result: ActionResult; update: (options?: { reset?: boolean }) => Promise<void> }) => {
			captcha.reset();
			const request =
				result.type === 'success' ? (result.data?.passkeyRequest as PasskeyRequest | undefined) : undefined;
			if (!request) {
				busy = false;
				await update({ reset: false });
				return;
			}
			const outcome = await runPasskeyCeremony('request', request.publicKey);
			if (!outcome.ok) {
				busy = false;
				message = outcome.cancelled ? '' : 'Passkey not accepted. Try again.';
				return;
			}
			pending = { challengeId: request.challengeId, credential: outcome.credential };
			await tick();
			verifyForm?.requestSubmit();
		};
	};

	const verify: SubmitFunction = () => {
		return async ({ update }) => {
			busy = false;
			await update();
		};
	};
</script>

{#if supported}
	<div class="passkey-login">
		{#if error || message}
			<div class="callout callout-danger" role="alert">{error || message}</div>
		{/if}
		<form method="POST" action="?/passkeyStart" use:enhance={start}>
			<button class="btn btn-secondary btn-block" type="submit" disabled={busy}>
				{busy ? 'Waiting for passkey…' : 'Log in with a passkey'}
			</button>
		</form>
		<form method="POST" action="?/passkeyVerify" bind:this={verifyForm} use:enhance={verify} hidden>
			<input type="hidden" name="redirectTo" value={redirectTo} />
			<input type="hidden" name="challengeId" value={pending.challengeId} />
			<input type="hidden" name="credential" value={pending.credential} />
		</form>
	</div>
{/if}

<style>
	.passkey-login {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		margin-top: var(--space-4);
	}
</style>
