<script lang="ts">
	import { enhance } from '$app/forms';
	import { submitWithCaptcha, type Captcha } from '$lib/turnstile.svelte';

	type Props = {
		mode: 'login' | 'signup';
		error?: string;
		email?: string;
		magicLinkSent?: boolean;
		magicLinkEmail?: string;
		captcha: Captcha;
	};

	let {
		mode,
		error,
		email = '',
		magicLinkSent = false,
		magicLinkEmail,
		captcha
	}: Props = $props();

	let submittingPassword = $state(false);
	let submittingMagicLink = $state(false);

	const passwordLabel = $derived(
		mode === 'signup'
			? submittingPassword
				? 'Creating account…'
				: 'Create account'
			: submittingPassword
				? 'Logging in…'
				: 'Log in'
	);

	const magicLinkLabel = $derived(
		submittingMagicLink ? 'Sending link…' : mode === 'signup' ? 'Email me a sign-up link' : 'Email me a login link'
	);
</script>

{#if magicLinkSent && magicLinkEmail}
	<div class="callout callout-success" role="status">
		<p>
			Check <strong>{magicLinkEmail}</strong> for a {mode === 'signup' ? 'sign-up' : 'login'} link. It expires
			after a short time.
		</p>
	</div>
{:else}
	{#if error}
		<div class="callout callout-danger" role="alert">{error}</div>
	{/if}

	<form
		method="POST"
		action="?/password"
		use:enhance={submitWithCaptcha(captcha, (value) => (submittingPassword = value))}
		class="stack form-stack"
	>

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
				minlength={mode === 'signup' ? 8 : undefined}
				required
			/>
			{#if mode === 'signup'}
				<span class="field-hint">At least 8 characters.</span>
			{/if}
		</div>

		<button class="btn btn-primary btn-block" type="submit" disabled={submittingPassword}>
			{passwordLabel}
		</button>
	</form>

	<div class="auth-divider" role="separator"><span>or</span></div>

	<form
		method="POST"
		action="?/magicLink"
		use:enhance={submitWithCaptcha(captcha, (value) => (submittingMagicLink = value))}
		class="stack form-stack"
	>

		<div class="field">
			<label class="field-label" for="magic-email">Email</label>
			<input
				class="input"
				id="magic-email"
				name="email"
				type="email"
				autocomplete="email"
				required
				value={email}
			/>
		</div>

		<button class="btn btn-secondary btn-block" type="submit" disabled={submittingMagicLink}>
			{magicLinkLabel}
		</button>
	</form>
{/if}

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

	.auth-divider {
		display: flex;
		align-items: center;
		gap: var(--space-4);
		margin: var(--space-5) 0;
		color: var(--color-ink-muted);
		font-size: var(--text-xs);
		text-transform: uppercase;
		letter-spacing: 0.06em;
	}

	.auth-divider::before,
	.auth-divider::after {
		content: '';
		flex: 1;
		border-top: 1px solid var(--color-border);
	}
</style>
