<script lang="ts">
	import { onMount } from 'svelte';
	import Sheet from '$lib/components/Sheet.svelte';
	import { historyAvailable } from '$lib/client/history';
	import { beforeSignOut, defaultRemoveHistory } from '$lib/client/sign-out';
	import { installState } from '$lib/install.svelte';

	/**
	 * Log out, client side first: this device always stops getting
	 * notifications, and when it holds sales history we ask whether to remove
	 * it. Then the form posts to /auth/logout. Without JavaScript the plain
	 * form still logs out.
	 *
	 * `scope="global"` ends every session for the account (all devices).
	 */
	let {
		userId,
		scope = 'local',
		label = scope === 'global' ? 'Log out on all devices' : 'Log out',
		class: className = 'btn btn-ghost btn-sm btn-block'
	}: {
		userId: string;
		scope?: 'local' | 'global';
		label?: string;
		class?: string;
	} = $props();

	let form = $state<HTMLFormElement>();
	let open = $state(false);
	let removeHistory = $state(true);
	let busy = $state(false);

	const action = $derived(scope === 'global' ? '/auth/logout?scope=global' : '/auth/logout');
	const title = $derived(scope === 'global' ? 'Log out on all devices?' : 'Log out?');
	const description = $derived(
		scope === 'global'
			? 'Every phone and computer signed in to this account is logged out and stops getting notifications.'
			: undefined
	);

	onMount(() => installState.start());

	async function signOut(remove: boolean) {
		if (busy) return;
		busy = true;
		await beforeSignOut({ userId, removeHistory: remove });
		form?.submit();
	}

	function ask(event: MouseEvent) {
		event.preventDefault();
		if (busy) return;
		if (!historyAvailable() && scope === 'local') {
			// Nothing saved on this device: no question to ask, but still
			// unsubscribe this device's notifications first.
			void signOut(false);
			return;
		}
		removeHistory = historyAvailable() ? defaultRemoveHistory(installState.standalone) : false;
		busy = false;
		open = true;
	}
</script>

<form method="POST" {action} class="logout-form" bind:this={form}>
	<button class={className} type="submit" onclick={ask} disabled={busy && !open} aria-busy={busy && !open}>
		{busy && !open ? 'Logging out…' : label}
	</button>
</form>

<Sheet bind:open {title} {description} {busy}>
	<div class="signout">
		{#if historyAvailable()}
			<label class="checkbox-row remove-row">
				<input type="checkbox" bind:checked={removeHistory} disabled={busy} />
				<span>
					<span class="field-label">Also remove sales history from this device</span>
					<span class="remove-hint">
						{removeHistory
							? 'Figures saved on this device for your reports are deleted. They build up again next time you sign in.'
							: 'Figures saved on this device stay here, ready for when you sign back in.'}
					</span>
				</span>
			</label>
		{/if}
		<div class="sheet-actions">
			<button
				class="btn btn-primary btn-block"
				type="button"
				onclick={() => signOut(removeHistory)}
				disabled={busy}
				aria-busy={busy}
			>
				{busy ? 'Logging out…' : scope === 'global' ? 'Log out everywhere' : 'Log out'}
			</button>
			<button class="btn btn-ghost btn-block" type="button" onclick={() => (open = false)} disabled={busy}>
				Cancel
			</button>
		</div>
	</div>
</Sheet>

<style>
	.logout-form {
		margin: 0;
	}

	.signout {
		display: flex;
		flex-direction: column;
		gap: var(--space-5);
	}

	.remove-row {
		align-items: flex-start;
		min-height: 44px;
	}

	.remove-row > span {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}

	.remove-hint {
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
	}
</style>
