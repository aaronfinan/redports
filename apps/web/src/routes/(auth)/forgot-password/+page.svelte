<script lang="ts">
	import { enhance } from '$app/forms';
	import TurnstileWidget from '$lib/components/TurnstileWidget.svelte';
	import { Captcha, submitWithCaptcha } from '$lib/turnstile.svelte';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const captcha = new Captcha();
	let submitting = $state(false);
</script>

<svelte:head>
	<title>Forgot password - Redports</title>
</svelte:head>

<h1>Reset your password</h1>
<p class="lede">Enter your email and we'll send you a link to choose a new password.</p>

{#if form?.resetEmailSent}
	<div class="callout callout-success" role="status">
		<p>
			If an account exists for <strong>{form.email}</strong>, you'll receive a reset link shortly. Check your
			inbox and spam folder.
		</p>
	</div>
{:else}
	{#if form?.error ?? data.error}
		<div class="callout callout-danger" role="alert">{form?.error ?? data.error}</div>
	{/if}

	<form
		method="POST"
		use:enhance={submitWithCaptcha(captcha, (value) => (submitting = value))}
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
				value={form?.email ?? data.email ?? ''}
			/>
		</div>

		<button class="btn btn-primary btn-block" type="submit" disabled={submitting}>
			{submitting ? 'Sending link…' : 'Send reset link'}
		</button>
	</form>

	<TurnstileWidget {captcha} />
{/if}

<p class="switch-link"><a href="/login">Back to log in</a></p>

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

	.form-stack {
		gap: var(--space-5);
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
