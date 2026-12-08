<script lang="ts">
	import { enhance } from '$app/forms';
	import AuthProviders from '$lib/components/AuthProviders.svelte';
	import TurnstileWidget from '$lib/components/TurnstileWidget.svelte';
	import { Captcha, submitWithCaptcha } from '$lib/turnstile.svelte';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const captcha = new Captcha();
	let resending = $state(false);

	const showResendConfirmation = $derived(
		form?.emailConfirmationRequired || form?.confirmationResent || data.error?.includes('confirmation link')
	);
</script>

<svelte:head>
	<title>Log in - Redports</title>
</svelte:head>

<h1>Welcome back</h1>
<p class="lede">Log in with your password or a one-time email link.</p>

<TurnstileWidget {captcha} />

{#if form?.confirmationResent}
	<div class="callout callout-success" role="status">
		<p>Sent another confirmation link to <strong>{form.email}</strong>.</p>
	</div>
{/if}

{#if showResendConfirmation}
	<form
		method="POST"
		action="?/resendConfirmation"
		class="resend-form"
		use:enhance={submitWithCaptcha(captcha, (value) => (resending = value))}
	>
		{#if form?.email}
			<input type="hidden" name="email" value={form.email} />
			<button class="btn btn-secondary btn-block" type="submit" disabled={resending}>
				{resending ? 'Sending…' : 'Resend confirmation email'}
			</button>
		{:else}
			<div class="field">
				<label class="field-label" for="resend-email">Email</label>
				<input class="input" id="resend-email" name="email" type="email" autocomplete="email" required />
			</div>
			<button class="btn btn-secondary btn-block" type="submit" disabled={resending}>
				{resending ? 'Sending…' : 'Resend confirmation email'}
			</button>
		{/if}
	</form>
{/if}

<AuthProviders
	mode="login"
	error={form?.error ?? data.error ?? undefined}
	email={form?.email ?? ''}
	magicLinkSent={form?.magicLinkSent ?? false}
	magicLinkEmail={form?.email}
	{captcha}
/>

<p class="switch-link">Don't have an account? <a href="/signup">Sign up</a></p>

<style>
	h1 {
		font-size: var(--text-xl);
		margin-bottom: var(--space-2);
	}

	.lede {
		color: var(--color-ink-muted);
		font-size: var(--text-sm);
		margin-bottom: var(--space-6);
	}

	.resend-form {
		margin-bottom: var(--space-5);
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
