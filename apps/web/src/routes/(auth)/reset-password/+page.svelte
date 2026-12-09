<script lang="ts">
	import { enhance } from '$app/forms';
	import { PASSWORD_MIN_LENGTH, PASSWORD_RULE_HINT } from '$lib/password';
	import type { ActionData } from './$types';

	let { form }: { form: ActionData } = $props();

	let submitting = $state(false);
</script>

<svelte:head>
	<title>Choose a new password - Redports</title>
</svelte:head>

<h1>Choose a new password</h1>
<p class="lede">Enter a new password.</p>

{#if form?.error}
	<div class="callout callout-danger" role="alert">{form.error}</div>
{/if}

<form
	method="POST"
	use:enhance={() => {
		submitting = true;
		return async ({ update }) => {
			submitting = false;
			await update();
		};
	}}
	class="stack form-stack"
>
	<div class="field">
		<label class="field-label" for="password">New password</label>
		<input
			class="input"
			id="password"
			name="password"
			type="password"
			autocomplete="new-password"
			minlength={PASSWORD_MIN_LENGTH}
			aria-describedby="password-hint"
			required
		/>
		<span class="field-hint" id="password-hint">{PASSWORD_RULE_HINT}</span>
	</div>

	<div class="field">
		<label class="field-label" for="confirmPassword">Confirm password</label>
		<input
			class="input"
			id="confirmPassword"
			name="confirmPassword"
			type="password"
			autocomplete="new-password"
			minlength={PASSWORD_MIN_LENGTH}
			required
		/>
	</div>

	<button class="btn btn-primary btn-block" type="submit" disabled={submitting}>
		{submitting ? 'Updating password…' : 'Update password'}
	</button>
</form>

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
</style>
