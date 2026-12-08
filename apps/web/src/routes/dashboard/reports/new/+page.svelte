<script lang="ts">
	import { onMount } from 'svelte';
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import { moreReportsMailto, reportLimitMessage, resolveBrowserTimeZone } from '@redports/core';
	import type { ActionData } from './$types';

	let { form }: { form: ActionData } = $props();
	let submitting = $state(false);
	let timezone = $state('');
	let usage = $derived(page.data.usage);
	let atLimit = $derived(usage.reportCount >= usage.maxReports);
	const fieldError = $derived((form?.field as string | null | undefined) ?? null);
	/** The message, under the field it's about (or in the callout when it's about none). */
	const errorFor = (field: string) => (fieldError === field && form?.error ? form.error : '');

	let linkInput = $state<HTMLInputElement>();
	let canPaste = $state(false);
	let pasteNote = $state('');

	async function pasteLink() {
		pasteNote = '';
		try {
			const text = (await navigator.clipboard.readText()).trim();
			if (!text) {
				pasteNote = 'Nothing to paste. Copy the shareable link in Red61 first.';
				return;
			}
			if (linkInput) {
				linkInput.value = text;
				linkInput.focus();
			}
		} catch {
			pasteNote = "Couldn't read the clipboard. Long-press the field and choose Paste.";
		}
	}

	onMount(() => {
		// Step 2's schedule starts in this device's timezone.
		timezone = resolveBrowserTimeZone();
		canPaste = typeof navigator !== 'undefined' && typeof navigator.clipboard?.readText === 'function';
	});
</script>

<svelte:head>
	<title>Add report - Redports</title>
</svelte:head>

<div class="step-head">
	<a href="/dashboard" class="back-link">← Reports</a>
	<p class="step-label">Step 1 of 2</p>
	<h1>Add a report</h1>
	<p class="page-sub">Connect a Red61 Full Sales report. Next, choose how updates arrive.</p>
</div>

{#if atLimit}
	<div class="callout callout-warning callout-flow" role="status">
		<p>{reportLimitMessage(usage.maxReports)}</p>
		<p class="callout-detail">
			Redports is free, so each account has a limit. Remove a report that's no longer needed, or get in touch for more room.
		</p>
		<a href={moreReportsMailto()} class="btn btn-primary btn-sm">Get in touch</a>
	</div>
{/if}

<div class="layout">
	<form
		method="POST"
		use:enhance={() => {
			submitting = true;
			return async ({ update }) => {
				submitting = false;
				await update({ reset: false });
			};
		}}
		class="panel stack form-stack"
		aria-busy={submitting}
	>
		{#if form?.error && !fieldError}
			<div class="callout callout-danger" role="alert">
				<p>{form.error}</p>
				{#if form.limitExceeded}
					<a href={moreReportsMailto()} class="btn btn-primary btn-sm">Get in touch</a>
				{/if}
			</div>
		{/if}

		<details class="help">
			<summary>Where do I find these?</summary>
			<ol class="tutorial-steps">
				<li>Log in to Red61.</li>
				<li>Click <strong>New Report</strong>.</li>
				<li>Set Report Type to <strong>Full Sales</strong>.</li>
				<li>Choose the report criteria (for example, <strong>Active Season</strong>).</li>
				<li>Click <strong>Save For Later</strong>.</li>
				<li>Go to <strong>Saved Reports</strong> and find the report just saved.</li>
				<li>Click <strong>Edit Report</strong> (the pen icon).</li>
				<li>Go to <strong>Datasource Link</strong>, then click <strong>Generate Shareable Link</strong>.</li>
				<li>Create a username and password. These must be different to your Red61 login credentials.</li>
				<li>Click <strong>Generate</strong>.</li>
				<li>Paste the new username, password and shareable link here.</li>
			</ol>
		</details>

		<div class="field">
			<label class="field-label" for="name">Report name</label>
			<input
				class="input"
				id="name"
				name="name"
				type="text"
				maxlength="20"
				required
				placeholder="Main Hall"
				autocomplete="off"
				aria-invalid={fieldError === 'name' ? 'true' : undefined}
				aria-describedby="name-hint name-error"
				value={form?.values?.name ?? ''}
			/>
			<span class="field-hint" id="name-hint">Up to 20 characters. This is the name shown in notifications.</span>
			<p class="field-error" id="name-error" role="alert">{errorFor('name')}</p>
		</div>

		<div class="field">
			<label class="field-label" for="shareableLink">Shareable link</label>
			<div class="with-action">
				<input
					bind:this={linkInput}
					class="input"
					id="shareableLink"
					name="shareableLink"
					type="url"
					inputmode="url"
					autocomplete="off"
					required
					placeholder="https://reports.red61.com/..."
					aria-invalid={fieldError === 'shareableLink' ? 'true' : undefined}
					aria-describedby="shareableLink-error shareableLink-note"
					value={form?.values?.shareableLink ?? ''}
				/>
				{#if canPaste}
					<button class="btn btn-secondary paste-btn" type="button" onclick={pasteLink}>Paste</button>
				{/if}
			</div>
			<p class="field-error" id="shareableLink-error" role="alert">{errorFor('shareableLink')}</p>
			<p class="field-hint" id="shareableLink-note" aria-live="polite">{pasteNote}</p>
		</div>

		<div class="field">
			<label class="field-label" for="username">Shareable link username</label>
			<input
				class="input"
				id="username"
				name="username"
				type="text"
				required
				autocomplete="off"
				autocapitalize="none"
				spellcheck="false"
				aria-invalid={fieldError === 'username' ? 'true' : undefined}
				aria-describedby="username-error"
				value={form?.values?.username ?? ''}
			/>
			<p class="field-error" id="username-error" role="alert">{errorFor('username')}</p>
		</div>

		<div class="field">
			<label class="field-label" for="password">Shareable link password</label>
			<input
				class="input"
				id="password"
				name="password"
				type="password"
				required
				autocomplete="new-password"
				aria-invalid={fieldError === 'password' ? 'true' : undefined}
				aria-describedby="password-hint password-error"
			/>
			<span class="field-hint" id="password-hint">Stored encrypted. Only used to fetch the report.</span>
			<p class="field-error" id="password-error" role="alert">{errorFor('password')}</p>
		</div>

		<input type="hidden" name="timezone" value={timezone} />

		<div class="form-actions">
			<button class="btn btn-primary btn-block" type="submit" disabled={submitting || atLimit} aria-busy={submitting}>
				{submitting ? 'Checking with Red61…' : 'Continue'}
			</button>
			<p class="action-note" aria-live="polite">
				{submitting ? 'This can take a few seconds.' : 'The report is fetched once to check it works.'}
			</p>
		</div>
	</form>
</div>

<style>
	.step-head {
		margin-bottom: var(--space-6);
	}

	.step-head h1 {
		font-size: var(--text-2xl);
	}

	.back-link {
		margin-bottom: var(--space-3);
	}

	.layout {
		max-width: 34rem;
	}

	.step-label {
		margin: 0 0 var(--space-1);
		font-size: var(--text-sm);
		font-weight: 600;
		color: var(--color-ink-muted);
	}

	.help {
		border-radius: var(--radius-md);
		background: var(--color-surface-sunken);
		padding: 0 var(--space-4);
	}

	.help summary {
		display: flex;
		align-items: center;
		min-height: 44px;
		cursor: pointer;
		font-size: var(--text-sm);
		font-weight: 600;
	}

	.help summary:focus-visible {
		outline: 2px solid var(--color-accent);
		outline-offset: 2px;
		border-radius: var(--radius-sm);
	}

	.help[open] {
		padding-bottom: var(--space-4);
	}

	.form-actions {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.form-actions .btn {
		min-height: 48px;
	}

	.action-note {
		margin: 0;
		font-size: var(--text-xs);
		color: var(--color-ink-faint);
		text-align: center;
	}

	@media (max-width: 540px) {
		/* Keep the primary action in reach above the keyboard and home bar. */
		.form-actions {
			position: sticky;
			bottom: var(--sticky-bottom, 0px);
			margin: 0 calc(-1 * var(--space-4)) calc(-1 * var(--space-4));
			padding: var(--space-3) var(--space-4) max(var(--space-3), var(--sticky-safe-bottom, env(safe-area-inset-bottom)));
			background: var(--color-surface);
			border-top: 1px solid var(--color-border);
			border-radius: 0 0 var(--radius-lg) var(--radius-lg);
		}
	}

	.form-stack {
		gap: var(--space-5);
	}

	.field-error:empty,
	.field-hint:empty {
		display: none;
	}

	.field-error {
		margin: 0;
	}

	.with-action {
		display: flex;
		gap: var(--space-2);
	}

	.with-action .input {
		flex: 1;
		min-width: 0;
	}

	.paste-btn {
		flex: none;
		min-height: 44px;
	}

	.callout p {
		margin: 0;
	}

	.callout .btn {
		margin-top: var(--space-3);
	}

	.callout .callout-detail {
		margin-top: var(--space-1);
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}

	.tutorial-steps {
		margin: 0;
		padding-left: var(--space-5);
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}

	.tutorial-steps strong {
		color: var(--color-ink);
	}
</style>
