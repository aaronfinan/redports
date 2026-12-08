<script lang="ts">
	import type { Snippet } from 'svelte';

	/**
	 * The one sheet: a bottom sheet on phones (grabber, swipe down to close)
	 * and a dialog on wider screens, built on the native modal <dialog>:
	 * focus stays inside, Escape closes it and the page behind is inert.
	 * Every sheet and dialog in the app uses it, the tip jar included.
	 */
	let {
		open = $bindable(false),
		title,
		description,
		busy = false,
		class: className = '',
		onopen,
		children
	}: {
		open?: boolean;
		title: string;
		description?: string;
		/** While true, the backdrop, Escape and swiping don't close it. */
		busy?: boolean;
		class?: string;
		/** Runs each time it opens, before it shows (reset form state here). */
		onopen?: () => void;
		children: Snippet;
	} = $props();

	const uid = $props.id();
	const id = `sheet-${uid}`;
	let dialog = $state<HTMLDialogElement>();
	let heading = $state<HTMLHeadingElement>();

	$effect(() => {
		if (!dialog) return;
		if (open && !dialog.open) {
			onopen?.();
			dialog.showModal();
			heading?.focus();
		} else if (!open && dialog.open) {
			dialog.close();
		}
	});

	$effect(() => {
		if (!open || typeof document === 'undefined') return;
		const root = document.documentElement;
		const previous = root.style.overflow;
		root.style.overflow = 'hidden';
		return () => {
			root.style.overflow = previous;
		};
	});

	function handleCancel(event: Event) {
		if (busy) event.preventDefault();
	}

	function handleClose() {
		open = false;
		dragY = 0;
	}

	function handleBackdropClick(event: MouseEvent) {
		if (event.target === dialog && !busy) open = false;
	}

	// Swipe down on the grabber or heading to close (bottom-sheet layout).
	// A touch shortcut only: Escape, the backdrop and each sheet's Cancel do
	// the same for everyone.
	let dragY = $state(0);
	let dragStart: number | null = null;

	function onDragStart(event: PointerEvent) {
		if (busy || !window.matchMedia('(max-width: 640px)').matches) return;
		dragStart = event.clientY;
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
	}

	function onDragMove(event: PointerEvent) {
		if (dragStart === null) return;
		dragY = Math.max(0, event.clientY - dragStart);
	}

	function onDragEnd() {
		if (dragStart === null) return;
		dragStart = null;
		if (dragY > 96) open = false;
		dragY = 0;
	}
</script>

<dialog
	bind:this={dialog}
	class="sheet {className}"
	aria-labelledby={`${id}-title`}
	aria-describedby={description ? `${id}-desc` : undefined}
	oncancel={handleCancel}
	onclose={handleClose}
	onclick={handleBackdropClick}
>
	<div class="sheet-body" class:dragging={dragY > 0} style:transform={dragY > 0 ? `translateY(${dragY}px)` : null}>
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="sheet-handle"
			onpointerdown={onDragStart}
			onpointermove={onDragMove}
			onpointerup={onDragEnd}
			onpointercancel={onDragEnd}
		>
			<span class="grabber" aria-hidden="true"></span>
			<h2 id={`${id}-title`} tabindex="-1" bind:this={heading}>{title}</h2>
			{#if description}
				<p id={`${id}-desc`} class="sheet-desc">{description}</p>
			{/if}
		</div>
		{@render children()}
	</div>
</dialog>

<style>
	.sheet {
		width: min(26rem, calc(100vw - 2 * var(--space-4)));
		max-width: none;
		max-height: calc(100dvh - 2 * var(--space-6));
		margin: auto;
		padding: 0;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
		background: var(--color-surface);
		color: var(--color-ink);
		box-shadow: var(--shadow-overlay);
	}

	.sheet::backdrop {
		background: oklch(21% 0.012 25 / 0.45);
	}

	.sheet[open] {
		animation: dialog-in var(--duration-base) var(--ease-out-quart);
	}

	.sheet[open]::backdrop {
		animation: backdrop-in var(--duration-base) var(--ease-out-quart);
	}

	.sheet-body {
		max-height: inherit;
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: var(--space-6);
	}

	.sheet-body:not(.dragging) {
		transition: transform var(--duration-base) var(--ease-out-quart);
	}

	.grabber {
		display: none;
	}

	h2 {
		font-size: var(--text-lg);
		margin: 0 0 var(--space-2);
		text-wrap: balance;
	}

	h2:focus {
		outline: none;
	}

	.sheet-desc {
		margin: 0 0 var(--space-5);
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
		text-wrap: pretty;
	}

	@media (max-width: 640px) {
		.sheet {
			width: 100%;
			max-height: calc(100dvh - var(--space-8));
			margin: auto 0 0;
			border: none;
			border-radius: var(--radius-lg) var(--radius-lg) 0 0;
		}

		.sheet[open] {
			animation-name: sheet-in;
		}

		.sheet-body {
			padding: var(--space-2) var(--space-5) calc(var(--space-5) + env(safe-area-inset-bottom));
		}

		.sheet-handle {
			touch-action: none;
		}

		.grabber {
			display: block;
			width: 2.5rem;
			height: 0.3125rem;
			margin: var(--space-1) auto var(--space-4);
			border-radius: var(--radius-full);
			background: var(--color-border-strong);
		}
	}

	@keyframes sheet-in {
		from {
			transform: translateY(100%);
		}
	}

	@keyframes dialog-in {
		from {
			opacity: 0;
			transform: translateY(0.5rem) scale(0.98);
		}
	}

	@keyframes backdrop-in {
		from {
			opacity: 0;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.sheet[open],
		.sheet[open]::backdrop {
			animation: none;
		}

		.sheet-body:not(.dragging) {
			transition: none;
		}
	}
</style>
