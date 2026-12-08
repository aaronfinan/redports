import { getContext, setContext } from 'svelte';

const TIP_JAR_KEY = Symbol('tip-jar');

/**
 * Opens and closes the one tip jar sheet mounted in the dashboard layout.
 * Kept in context (not a module singleton) so server renders never share it.
 */
export class TipJarController {
	isOpen = $state(false);

	open = () => {
		this.isOpen = true;
	};

	close = () => {
		this.isOpen = false;
	};
}

export function provideTipJar(): TipJarController {
	return setContext(TIP_JAR_KEY, new TipJarController());
}

/** The dashboard's tip jar, or null outside the dashboard. */
export function useTipJar(): TipJarController | null {
	return getContext<TipJarController | undefined>(TIP_JAR_KEY) ?? null;
}
