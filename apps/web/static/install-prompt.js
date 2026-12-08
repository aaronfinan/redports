// Chrome can fire beforeinstallprompt before the app hydrates. Keep it
// so the Install app button can use it later (see InstallAppButton).
// No preventDefault(): Chrome's own install pop-up still shows too.
// Loaded as a file, not inline, so the Content Security Policy needs no
// exception for it.
window.__redportsInstallLog = [];
window.addEventListener('beforeinstallprompt', function (e) {
	window.__redportsInstallLog.push({ type: 'beforeinstallprompt', at: Math.round(performance.now()), platforms: e.platforms });
	window.__redportsInstallPrompt = e;
	window.dispatchEvent(new Event('redports:installable'));
});
window.addEventListener('appinstalled', function () {
	window.__redportsInstallLog.push({ type: 'appinstalled', at: Math.round(performance.now()) });
	window.__redportsInstallPrompt = null;
	window.dispatchEvent(new Event('redports:installed'));
});
