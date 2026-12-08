<script lang="ts">
	import { page } from '$app/state';
	import Sheet from '$lib/components/Sheet.svelte';
	import {
		BILLING_CURRENCY_OPTIONS,
		DEFAULT_TIP_PRESET_INDEX,
		TIP_AMOUNTS,
		formatTipAmount,
		formatTipRange,
		parseTipAmount,
		tipButtonLabel,
		validateTipRequest,
		type TipCurrency,
		type TipInterval
	} from '@redports/core';

	/**
	 * The tip jar, in the shared Sheet (bottom sheet on phones, dialog on
	 * wider screens). Pressing the button asks the server for a Stripe
	 * Checkout page and goes there; no Stripe script runs on Redports.
	 */
	let {
		open = $bindable(false),
		currency: initialCurrency
	}: {
		open?: boolean;
		currency: TipCurrency;
	} = $props();

	let otherInput = $state<HTMLInputElement>();

	// svelte-ignore state_referenced_locally
	let currency = $state<TipCurrency>(initialCurrency);
	let interval = $state<TipInterval>('one_off');
	let choice = $state<string>(String(DEFAULT_TIP_PRESET_INDEX));
	let otherText = $state('');
	let submitting = $state(false);
	let error = $state('');
	let otherInvalid = $state(false);

	const config = $derived(TIP_AMOUNTS[currency]);
	const otherAmount = $derived(parseTipAmount(otherText));
	const amount = $derived(
		choice === 'other' ? otherAmount : config.presets[Number(choice)] ?? config.presets[DEFAULT_TIP_PRESET_INDEX]
	);
	const amountInRange = $derived(amount !== null && amount >= config.min && amount <= config.max);
	const buttonLabel = $derived(
		amount !== null && amountInRange ? tipButtonLabel(amount, currency, interval) : 'Tip'
	);

	// Each time it opens: fresh state, in the account's currency.
	function reset() {
		currency = initialCurrency;
		interval = 'one_off';
		choice = String(DEFAULT_TIP_PRESET_INDEX);
		otherText = '';
		error = '';
		otherInvalid = false;
		submitting = false;
	}

	function close() {
		open = false;
	}

	function chooseCurrency(next: TipCurrency) {
		currency = next;
		if (choice !== 'other') choice = String(DEFAULT_TIP_PRESET_INDEX);
		error = '';
		otherInvalid = false;
	}

	function chooseOther() {
		queueMicrotask(() => otherInput?.focus());
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (submitting) return;
		error = '';
		otherInvalid = false;

		const amountText =
			choice === 'other' ? otherText.trim() : String(config.presets[Number(choice)] / 100);
		const check = validateTipRequest({ amount: amountText, currency, interval });
		if (!check.ok) {
			error = choice === 'other' && !otherText.trim() ? 'Enter an amount.' : check.error;
			otherInvalid = choice === 'other';
			if (otherInvalid) otherInput?.focus();
			return;
		}

		submitting = true;
		try {
			const response = await fetch('/api/tips/checkout', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					amount: amountText,
					currency,
					interval,
					returnTo: `${page.url.pathname}${page.url.search}`
				})
			});
			const body = (await response.json().catch(() => null)) as { url?: string; error?: string } | null;
			if (!response.ok || !body?.url) {
				error = body?.error ?? "Couldn't reach Stripe. Check your connection and try again.";
				submitting = false;
				return;
			}
			location.assign(body.url);
		} catch {
			error = "Couldn't reach Stripe. Check your connection and try again.";
			submitting = false;
		}
	}

	// Coming back from Stripe with the back button restores this page from
	// the back/forward cache, mid-"loading": reset it.
	function handlePageShow(event: PageTransitionEvent) {
		if (event.persisted) submitting = false;
	}

</script>

<svelte:window onpageshow={handlePageShow} />

<Sheet
	bind:open
	title="Enjoying Redports?"
	description="Redports is free. If it saves you time, you can leave a tip to help keep it running."
	busy={submitting}
	class="tip-sheet"
	onopen={reset}
>
		<form class="tip-form" onsubmit={submit} novalidate>
			<fieldset class="segmented">
				<legend class="visually-hidden">How often</legend>
				<label>
					<input type="radio" name="tip-interval" value="one_off" bind:group={interval} />
					<span>One-off</span>
				</label>
				<label>
					<input type="radio" name="tip-interval" value="monthly" bind:group={interval} />
					<span>Monthly</span>
				</label>
			</fieldset>

			<div class="amount-head">
				<span class="field-label" id="tip-amount-label">Amount</span>
				<label class="currency-picker">
					<span class="visually-hidden">Currency</span>
					<select
						class="select currency-select"
						value={currency}
						onchange={(event) => chooseCurrency(event.currentTarget.value as TipCurrency)}
					>
						{#each BILLING_CURRENCY_OPTIONS as option (option.value)}
							<option value={option.value}>{option.value.toUpperCase()}</option>
						{/each}
					</select>
				</label>
			</div>

			<div class="amount-grid" role="radiogroup" aria-labelledby="tip-amount-label">
				{#each config.presets as preset, index (`${currency}-${preset}`)}
					<label class="amount-option">
						<input type="radio" name="tip-amount" value={String(index)} bind:group={choice} />
						<span>{formatTipAmount(preset, currency)}</span>
					</label>
				{/each}
				<label class="amount-option">
					<input type="radio" name="tip-amount" value="other" bind:group={choice} onchange={chooseOther} />
					<span>Other</span>
				</label>
			</div>

			{#if choice === 'other'}
				<div class="field other-field">
					<label class="visually-hidden" for="tip-other">Other amount</label>
					<div class="money-input" class:invalid={otherInvalid}>
						<span class="money-symbol" aria-hidden="true">{config.symbol}</span>
						<input
							bind:this={otherInput}
							bind:value={otherText}
							id="tip-other"
							class="input"
							type="text"
							inputmode="decimal"
							autocomplete="off"
							placeholder={String(config.presets[DEFAULT_TIP_PRESET_INDEX] / 100)}
							aria-invalid={otherInvalid}
							aria-describedby="tip-other-hint"
						/>
					</div>
					<span class="field-hint" id="tip-other-hint">Any amount between {formatTipRange(currency)}</span>
				</div>
			{/if}

			{#if interval === 'monthly' && amount !== null && amountInRange}
				<p class="monthly-note">{formatTipAmount(amount, currency)} a month · cancel any time</p>
			{/if}

			<p class="tip-error" role="alert" aria-live="assertive">
				{#if error}<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"
						><circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" stroke-width="1.8" /><path
							d="M10 6v5M10 14v.01"
							stroke="currentColor"
							stroke-width="2"
							stroke-linecap="round"
						/></svg
					>{error}{/if}
			</p>

			<div class="sheet-actions">
				<button class="btn btn-primary btn-block tip-submit" type="submit" disabled={submitting} aria-busy={submitting}>
					{#if submitting}
						<span class="spinner" aria-hidden="true"></span>
						Opening secure checkout…
					{:else}
						{buttonLabel}
					{/if}
				</button>
				<button class="btn btn-ghost btn-block" type="button" onclick={close} disabled={submitting}>
					Not now
				</button>
			</div>

			<p class="sheet-foot">Paid securely with Stripe: card, Apple Pay or Google Pay.</p>
		</form>
</Sheet>

<style>
	.tip-form {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}

	/* One-off / Monthly */
	.segmented {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: var(--space-1);
		margin: 0;
		padding: var(--space-1);
		border: none;
		border-radius: var(--radius-md);
		background: var(--color-surface-sunken);
	}

	.segmented label,
	.amount-option {
		position: relative;
		display: flex;
	}

	.segmented input,
	.amount-option input {
		position: absolute;
		opacity: 0;
		inset: 0;
		margin: 0;
		cursor: pointer;
	}

	.segmented span {
		flex: 1;
		display: flex;
		align-items: center;
		justify-content: center;
		min-height: 44px;
		border-radius: calc(var(--radius-md) - 2px);
		font-size: var(--text-sm);
		font-weight: 600;
		color: var(--color-ink-muted);
		transition:
			background-color var(--duration-fast) var(--ease-out-quart),
			color var(--duration-fast) var(--ease-out-quart);
	}

	.segmented input:checked + span {
		background: var(--color-surface);
		color: var(--color-ink);
		box-shadow: 0 1px 2px oklch(20% 0.02 260 / 0.12);
	}

	.segmented input:focus-visible + span,
	.amount-option input:focus-visible + span {
		outline: 2px solid var(--color-accent);
		outline-offset: 2px;
	}

	.amount-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		margin-bottom: calc(var(--space-2) * -1);
	}

	.currency-select {
		width: auto;
		min-height: 44px;
		padding-block: var(--space-2);
		font-size: var(--text-sm);
		font-weight: 600;
	}

	.amount-grid {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: var(--space-2);
	}

	.amount-option span {
		flex: 1;
		display: flex;
		align-items: center;
		justify-content: center;
		min-height: 52px;
		padding: 0 var(--space-2);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		font-size: var(--text-base);
		font-weight: 650;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
		transition:
			border-color var(--duration-fast) var(--ease-out-quart),
			background-color var(--duration-fast) var(--ease-out-quart);
	}

	.amount-option:hover span {
		border-color: var(--color-ink-faint);
	}

	/* Selected: a 2px oxblood edge on white. Errors use the red wash
	   instead, so the two never look alike. */
	.amount-option input:checked + span {
		border-color: var(--color-accent);
		color: var(--color-accent-active);
		box-shadow: inset 0 0 0 1px var(--color-accent);
	}

	.money-input.invalid .input {
		border-color: var(--color-danger);
		background: var(--color-danger-tint);
	}

	.other-field {
		gap: var(--space-1);
	}

	.money-input {
		position: relative;
		display: flex;
		align-items: center;
	}

	.money-symbol {
		position: absolute;
		left: var(--space-4);
		font-weight: 600;
		color: var(--color-ink-muted);
		pointer-events: none;
	}

	.money-input .input {
		padding-left: calc(var(--space-4) + 2.25ch);
		min-height: 48px;
		font-size: var(--text-md);
		font-variant-numeric: tabular-nums;
	}

	.monthly-note {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
		text-align: center;
	}

	.tip-error {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: var(--space-2);
		margin: 0;
		font-size: var(--text-sm);
		font-weight: 600;
		color: var(--color-danger);
		text-align: center;
	}

	.tip-error svg {
		flex: none;
	}

	.tip-error:empty {
		display: none;
	}

	.tip-submit {
		gap: var(--space-2);
	}

	.spinner {
		width: 1em;
		height: 1em;
		border: 2px solid currentColor;
		border-right-color: transparent;
		border-radius: var(--radius-full);
		animation: spin 700ms linear infinite;
	}

	.sheet-foot {
		margin: 0;
		font-size: var(--text-xs);
		color: var(--color-ink-faint);
		text-align: center;
	}

	@media (max-width: 640px) {
		.amount-grid {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.spinner {
			animation-duration: 2s;
		}
	}
</style>
