<script lang="ts">
	// Install diagnostics: shows what this browser reports about installing
	// Redports as an app, so a "no install option" report can be traced to a
	// cause. Public (no login) and noindex. Everything runs in the browser;
	// nothing is sent anywhere.
	import { onMount } from 'svelte';

	type Status = 'pass' | 'fail' | 'warn' | 'info' | 'wait';
	interface Check {
		label: string;
		status: Status;
		detail: string;
	}

	interface InstallLogEntry {
		type: string;
		at: number;
		platforms?: string[];
	}

	let checks = $state<Check[]>([]);
	let seconds = $state(0);
	let taps = $state(0);
	let log = $state<InstallLogEntry[]>([]);
	let promptResult = $state('');
	let copied = $state(false);

	function getLog(): InstallLogEntry[] {
		return ((window as unknown as { __redportsInstallLog?: InstallLogEntry[] }).__redportsInstallLog ?? []).slice();
	}

	function hasPrompt() {
		return Boolean((window as unknown as { __redportsInstallPrompt?: unknown }).__redportsInstallPrompt);
	}

	async function fetchInfo(url: string) {
		try {
			const res = await fetch(url, { cache: 'no-store', redirect: 'manual' });
			return { ok: res.ok, status: res.status, type: res.headers.get('content-type') ?? '', res };
		} catch (error) {
			return { ok: false, status: 0, type: '', error: String(error) };
		}
	}

	function imageSize(src: string): Promise<string> {
		return new Promise((resolve) => {
			const img = new Image();
			img.onload = () => resolve(`${img.naturalWidth}x${img.naturalHeight}`);
			img.onerror = () => resolve('failed to load');
			img.src = src + (src.includes('?') ? '&' : '?') + 'check=' + Date.now();
		});
	}

	async function run() {
		const out: Check[] = [];
		const add = (label: string, status: Status, detail: string) => out.push({ label, status, detail });

		// Browser
		const ua = navigator.userAgent;
		const uaData = (navigator as unknown as { userAgentData?: { brands: { brand: string; version: string }[]; mobile: boolean; platform: string } }).userAgentData;
		const brands = uaData?.brands?.map((b) => `${b.brand} ${b.version}`).join(', ') ?? 'n/a';
		add('Browser', 'info', `${brands} · platform ${uaData?.platform ?? '?'} · mobile ${uaData?.mobile ?? '?'}`);
		add('User agent', 'info', ua);

		// Chrome's "Desktop site" on a phone reports a Linux desktop UA but keeps touch.
		const desktopUA = navigator.maxTouchPoints > 0 && !/Android|iPhone|iPad/.test(ua) && /X11|Linux x86_64|Macintosh/.test(ua);
		add(
			'Desktop site mode',
			desktopUA ? 'warn' : 'pass',
			desktopUA
				? 'Touch screen with a desktop browser identity. On a phone this means "Desktop site" is on: turn it off in Chrome\'s ⋮ menu, as it hides the install option.'
				: 'Off.'
		);

		add('Secure (HTTPS)', isSecureContext ? 'pass' : 'fail', isSecureContext ? 'Yes' : 'Page is not a secure context.');
		add('In an iframe', window.top === window ? 'pass' : 'fail', window.top === window ? 'No' : 'Yes: install only works in a top-level page.');

		// Incognito heuristic: Chrome caps quota for incognito well below normal.
		try {
			const est = await navigator.storage?.estimate?.();
			const quotaMb = est?.quota ? Math.round(est.quota / 1024 / 1024) : null;
			const likelyIncognito = quotaMb !== null && quotaMb < 1200;
			add(
				'Incognito',
				likelyIncognito ? 'warn' : 'pass',
				`Storage quota ${quotaMb ?? '?'} MB. ${likelyIncognito ? 'Low quota: this may be an Incognito tab, which can\'t install apps.' : 'Looks like a normal tab.'}`
			);
		} catch {
			add('Incognito', 'info', 'Could not check.');
		}

		// Display mode
		const modes = ['standalone', 'minimal-ui', 'fullscreen', 'browser'].filter((m) => matchMedia(`(display-mode: ${m})`).matches);
		add(
			'Display mode',
			modes.includes('browser') ? 'pass' : 'warn',
			`${modes.join(', ') || 'unknown'}${modes.includes('browser') ? '' : ': already running as an installed app'}`
		);

		// Manifest
		const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
		if (!link) {
			add('Manifest link', 'fail', 'No <link rel="manifest"> on this page.');
		} else {
			add('Manifest link', 'pass', link.href);
			const m = await fetchInfo(link.href);
			if (!m.ok || !('res' in m) || !m.res) {
				add('Manifest fetch', 'fail', `HTTP ${m.status} ${'error' in m ? m.error : ''}`);
			} else {
				add('Manifest fetch', /json/.test(m.type) ? 'pass' : 'warn', `HTTP ${m.status} · ${m.type}`);
				try {
					const manifest = await m.res.json();
					const need = ['name', 'start_url', 'display', 'icons'].filter((k) => !manifest[k]);
					add('Manifest fields', need.length ? 'fail' : 'pass', need.length ? `Missing: ${need.join(', ')}` : `id ${manifest.id} · start_url ${manifest.start_url} · scope ${manifest.scope} · display ${manifest.display}`);
					add('prefer_related_applications', manifest.prefer_related_applications ? 'fail' : 'pass', String(manifest.prefer_related_applications ?? 'absent'));

					const scope = new URL(manifest.scope ?? '/', link.href).href;
					add('Page in scope', location.href.startsWith(scope) ? 'pass' : 'fail', `${location.href} vs ${scope}`);

					for (const icon of manifest.icons ?? []) {
						const url = new URL(icon.src, link.href).href;
						const size = await imageSize(url);
						const ok = size === icon.sizes;
						add(`Icon ${icon.sizes} (${icon.purpose ?? 'any'})`, ok ? 'pass' : 'fail', `${icon.src} → ${size}`);
					}
					for (const shot of manifest.screenshots ?? []) {
						const url = new URL(shot.src, link.href).href;
						const size = await imageSize(url);
						add(`Screenshot ${shot.form_factor}`, size === shot.sizes ? 'pass' : 'warn', `${shot.src} → ${size}`);
					}
				} catch (error) {
					add('Manifest JSON', 'fail', `Could not parse: ${String(error)}`);
				}
			}
		}

		// Service worker
		if (!('serviceWorker' in navigator)) {
			add('Service worker', 'fail', 'Not supported in this browser/mode.');
		} else {
			const reg = await navigator.serviceWorker.getRegistration();
			const worker = reg?.active ?? reg?.waiting ?? reg?.installing;
			add(
				'Service worker',
				reg?.active ? 'pass' : reg ? 'warn' : 'fail',
				reg ? `${worker?.scriptURL ?? '?'} · ${worker?.state ?? 'no worker'} · controls page: ${navigator.serviceWorker.controller ? 'yes' : 'no (reload once)'}` : 'Not registered.'
			);
		}

		// Already installed?
		const related = (navigator as unknown as { getInstalledRelatedApps?: () => Promise<{ platform: string; url?: string; id?: string }[]> }).getInstalledRelatedApps;
		if (related) {
			try {
				const apps = await related.call(navigator);
				add(
					'Already installed',
					apps.length ? 'warn' : 'pass',
					apps.length
						? `Chrome reports Redports is already installed (${apps.map((a) => a.platform).join(', ')}). Installed apps don't get an install option; open it from the home screen or app drawer, or uninstall it to test again.`
						: 'Chrome reports no installed copy.'
				);
			} catch (error) {
				add('Already installed', 'info', `Check failed: ${String(error)}`);
			}
		} else {
			add('Already installed', 'info', 'getInstalledRelatedApps not available in this browser.');
		}

		add('Web Install API', 'info', typeof (navigator as unknown as { install?: unknown }).install === 'function' ? 'navigator.install available (desktop Chrome 158+)' : 'Not available (expected on Android)');

		checks = out;
	}

	onMount(() => {
		run();
		log = getLog();
		const start = performance.now();
		const tick = setInterval(() => {
			seconds = Math.floor((performance.now() - start) / 1000);
			log = getLog();
		}, 1000);
		const onTap = () => (taps += 1);
		window.addEventListener('pointerdown', onTap);
		const refresh = () => (log = getLog());
		window.addEventListener('redports:installable', refresh);
		window.addEventListener('redports:installed', refresh);
		return () => {
			clearInterval(tick);
			window.removeEventListener('pointerdown', onTap);
			window.removeEventListener('redports:installable', refresh);
			window.removeEventListener('redports:installed', refresh);
		};
	});

	let promptReceived = $derived(log.some((e) => e.type === 'beforeinstallprompt'));

	async function tryPrompt() {
		const w = window as unknown as { __redportsInstallPrompt?: { prompt(): Promise<void>; userChoice: Promise<{ outcome: string }> } | null };
		if (!w.__redportsInstallPrompt) {
			promptResult = 'No install event from Chrome yet.';
			return;
		}
		try {
			await w.__redportsInstallPrompt.prompt();
			const { outcome } = await w.__redportsInstallPrompt.userChoice;
			promptResult = `Chrome's install sheet opened. You chose: ${outcome}.`;
			w.__redportsInstallPrompt = null;
		} catch (error) {
			promptResult = `prompt() failed: ${String(error)}`;
		}
	}

	function report() {
		const lines = [
			`Redports install check · ${new Date().toISOString()}`,
			`On page ${seconds}s · taps ${taps} · install event: ${promptReceived ? 'RECEIVED' : 'not received'}`,
			...log.map((e) => `event ${e.type} at ${e.at}ms${e.platforms ? ' platforms ' + e.platforms.join(',') : ''}`),
			...checks.map((c) => `[${c.status.toUpperCase()}] ${c.label}: ${c.detail}`)
		];
		return lines.join('\n');
	}

	async function copyReport() {
		try {
			await navigator.clipboard.writeText(report());
			copied = true;
			setTimeout(() => (copied = false), 2000);
		} catch {
			copied = false;
		}
	}
</script>

<svelte:head>
	<title>Install check · Redports</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<main class="container check">
	<h1>Install check</h1>
	<p class="intro">
		What this browser reports about installing Redports. Tap anywhere on this page once, then leave it open for 30 seconds:
		Chrome only offers an install after that.
	</p>

	<section class="panel live" aria-live="polite">
		<div class="live-row">
			<span>Time on page</span>
			<strong class:met={seconds >= 30}>{seconds}s</strong>
		</div>
		<div class="live-row">
			<span>Taps</span>
			<strong class:met={taps > 0}>{taps}</strong>
		</div>
		<div class="live-row">
			<span>Install event from Chrome</span>
			<strong class:met={promptReceived} class:missing={!promptReceived && seconds >= 35 && taps > 0}>
				{promptReceived ? 'Received' : seconds >= 35 && taps > 0 ? 'Not received' : 'Waiting…'}
			</strong>
		</div>
		<button class="btn btn-secondary btn-sm" type="button" onclick={tryPrompt} disabled={!promptReceived}>
			Open Chrome's install sheet
		</button>
		{#if promptResult}<p class="prompt-result">{promptResult}</p>{/if}
	</section>

	<div class="actions">
		<button class="btn btn-primary btn-sm" type="button" onclick={copyReport}>{copied ? 'Copied' : 'Copy report'}</button>
		<button class="btn btn-ghost btn-sm" type="button" onclick={run}>Run checks again</button>
	</div>

	<ul class="checks">
		{#each checks as check, i (i)}
			<li class="check-item {check.status}">
				<span class="badge">{check.status === 'pass' ? '✓' : check.status === 'fail' ? '✕' : check.status === 'warn' ? '!' : 'i'}</span>
				<div>
					<p class="check-label">{check.label}</p>
					<p class="check-detail">{check.detail}</p>
				</div>
			</li>
		{:else}
			<li class="check-item info"><span class="badge">…</span><div><p class="check-label">Running checks</p></div></li>
		{/each}
	</ul>
</main>

<style>
	.check {
		max-width: 40rem;
		padding-block: var(--space-8);
	}

	h1 {
		margin: 0;
		font-size: var(--text-xl, 1.5rem);
	}

	.intro {
		color: var(--color-ink-muted);
		font-size: var(--text-sm);
		line-height: 1.5;
	}

	.live {
		display: grid;
		gap: var(--space-2);
		padding: var(--space-4);
		margin-block: var(--space-5);
	}

	.live-row {
		display: flex;
		justify-content: space-between;
		font-size: var(--text-sm);
	}

	.live-row strong.met {
		color: var(--color-success, oklch(52% 0.13 149));
	}

	.live-row strong.missing {
		color: var(--color-danger);
	}

	.prompt-result {
		margin: 0;
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
		margin-bottom: var(--space-4);
	}

	.checks {
		list-style: none;
		padding: 0;
		margin: 0;
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--space-2);
	}

	.check-item {
		min-width: 0;
		display: flex;
		gap: var(--space-3);
		padding: var(--space-3);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md);
		background: var(--color-surface);
	}

	.check-item > div {
		flex: 1;
		min-width: 0;
	}

	.badge {
		flex: none;
		width: 1.5rem;
		height: 1.5rem;
		border-radius: 999px;
		display: grid;
		place-items: center;
		font-size: var(--text-xs);
		font-weight: 700;
		background: var(--color-surface-sunken);
		color: var(--color-ink-muted);
	}

	.pass .badge {
		background: oklch(94% 0.05 149);
		color: oklch(42% 0.13 149);
	}

	.fail .badge {
		background: var(--color-danger-tint);
		color: var(--color-danger);
	}

	.warn .badge {
		background: oklch(94% 0.06 75);
		color: oklch(45% 0.14 75);
	}

	.check-label {
		margin: 0;
		overflow-wrap: anywhere;
		font-size: var(--text-sm);
		font-weight: 600;
	}

	.check-detail {
		margin: var(--space-1) 0 0;
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
		overflow-wrap: anywhere;
	}
</style>
