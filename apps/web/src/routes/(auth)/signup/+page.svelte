<script lang="ts">
	import { enhance } from '$app/forms';
	import AuthProviders from '$lib/components/AuthProviders.svelte';
	import TurnstileWidget from '$lib/components/TurnstileWidget.svelte';
	import { Captcha, submitWithCaptcha } from '$lib/turnstile.svelte';
	import type { ActionData } from './$types';

	let { form }: { form: ActionData } = $props();

	const captcha = new Captcha();
	let resending = $state(false);
</script>

<svelte:head>
	<title>Sign up - Redports</title>
</svelte:head>

<h1>Create your account</h1>
<p class="lede">Your Red61 sales on your phone: live in the app, with a daily notification.</p>

<TurnstileWidget {captcha} />

{#if form?.passwordConfirmationSent}
	<div class="callout callout-success" role="status">
		<p>
			{#if form.confirmationResent}
				Sent another confirmation link to <strong>{form.email}</strong>.
			{:else}
				Check <strong>{form.email}</strong> for a confirmation link to finish setting up your account.
			{/if}
		</p>
	</div>
	<form
		method="POST"
		action="?/resendConfirmation"
		class="resend-form"
		use:enhance={submitWithCaptcha(captcha, (value) => (resending = value))}
	>
		<input type="hidden" name="email" value={form.email ?? ''} />
		<button class="btn btn-secondary btn-block" type="submit" disabled={resending}>
			{resending ? 'Sending…' : 'Resend confirmation email'}
		</button>
	</form>
{:else}
	<AuthProviders
		mode="signup"
		error={form?.error}
		email={form?.email ?? ''}
		magicLinkSent={form?.magicLinkSent ?? false}
		magicLinkEmail={form?.email}
		{captcha}
	/>
{/if}

<p class="switch-link">Already have an account? <a href="/login">Log in</a></p>
<p class="privacy-link">
	We don't store your sales figures. <a href="/privacy">What we keep</a>
</p>

<style>
	h1 {
		font-size: var(--text-xl);
		margin-bottom: var(--space-2);
	}

	.privacy-link {
		margin-top: var(--space-3);
		text-align: center;
		font-size: var(--text-xs);
		color: var(--color-ink-faint);
	}

	.privacy-link a {
		color: var(--color-ink-muted);
	}

	.lede {
		color: var(--color-ink-muted);
		font-size: var(--text-sm);
		margin-bottom: var(--space-6);
	}

	.resend-form {
		margin-top: var(--space-4);
	}

	.switch-link {
		margin-top: var(--space-6);
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
		text-align: center;
	}

	.switch-link a {
		color: var(--color-accent);
		font-weight: 600;
		text-decoration: none;
		transition: color var(--duration-fast) var(--ease-out-quart);
	}

	.switch-link a:hover {
		color: var(--color-accent-hover);
	}
</style>
