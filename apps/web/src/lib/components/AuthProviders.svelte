<script lang="ts">
	import { enhance } from '$app/forms';
	import { PASSWORD_MIN_LENGTH, PASSWORD_RULE_HINT } from '$lib/password';
	import { submitWithCaptcha, type Captcha } from '$lib/turnstile.svelte';

	type Props = {
		mode: 'login' | 'signup';
		error?: string;
		email?: string;
		/** Login only: where to go afterwards. The server sanitises it again. */
		redirectTo?: string;
		captcha: Captcha;
	};

	let { mode, error, email = '', redirectTo, captcha }: Props = $props();

	let submittingPassword = $state(false);

	const passwordLabel = $derived(
		mode === 'signup'
			? submittingPassword
				? 'Creating account…'
				: 'Create account'
			: submittingPassword
				? 'Logging in…'
				: 'Log in'
	);
</script>

{#if error}
	<div class="callout callout-danger" role="alert">{error}</div>
{/if}

<form
	method="POST"
	action="?/password"
	use:enhance={submitWithCaptcha(captcha, (value) => (submittingPassword = value))}
	class="stack form-stack"
>
	{#if mode === 'login' && redirectTo}
		<input type="hidden" name="redirectTo" value={redirectTo} />
	{/if}

	<div class="field">
		<label class="field-label" for="email">Email</label>
		<input
			class="input"
			id="email"
			name="email"
			type="email"
			autocomplete="email"
			required
			value={email}
		/>
	</div>

	<div class="field">
		<div class="field-label-row">
			<label class="field-label" for="password">Password</label>
			{#if mode === 'login'}
				<a class="field-link" href="/forgot-password">Forgot password?</a>
			{/if}
		</div>
		<input
			class="input"
			id="password"
			name="password"
			type="password"
			autocomplete={mode === 'signup' ? 'new-password' : 'current-password'}
			minlength={mode === 'signup' ? PASSWORD_MIN_LENGTH : undefined}
			aria-describedby={mode === 'signup' ? 'password-hint' : undefined}
			required
		/>
		{#if mode === 'signup'}
			<span class="field-hint" id="password-hint">{PASSWORD_RULE_HINT}</span>
		{/if}
	</div>

	<button class="btn btn-primary btn-block" type="submit" disabled={submittingPassword}>
		{passwordLabel}
	</button>
</form>

<style>
	.field-label-row {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: var(--space-3);
	}

	.field-link {
		font-size: var(--text-xs);
		color: var(--color-accent);
		font-weight: 600;
		text-decoration: none;
		transition: color var(--duration-fast) var(--ease-out-quart);
	}

	.field-link:hover {
		color: var(--color-accent-hover);
	}

	.form-stack {
		gap: var(--space-5);
	}
</style>
