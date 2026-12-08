import { afterEach, describe, expect, it, vi } from 'vitest';
import { Captcha } from './turnstile.svelte';

afterEach(() => {
	vi.useRealTimers();
});

describe('Captcha', () => {
	it('is off without a site key and submits without a token', async () => {
		const captcha = new Captcha('');
		expect(captcha.enabled).toBe(false);
		expect(captcha.status).toBe('off');
		await expect(captcha.tokenForSubmit()).resolves.toBe('');
	});

	it('returns a token that is already available', async () => {
		const captcha = new Captcha('site-key');
		captcha.setToken('token-1');
		await expect(captcha.tokenForSubmit()).resolves.toBe('token-1');
	});

	it('waits for the widget when a submit comes first', async () => {
		const captcha = new Captcha('site-key');
		const pending = captcha.tokenForSubmit();
		expect(captcha.waiting).toBe(true);
		captcha.setToken('token-2');
		await expect(pending).resolves.toBe('token-2');
		expect(captcha.waiting).toBe(false);
	});

	it('gives up after the timeout', async () => {
		vi.useFakeTimers();
		const captcha = new Captcha('site-key');
		const pending = captcha.tokenForSubmit(1000);
		vi.advanceTimersByTime(1000);
		await expect(pending).resolves.toBeNull();
	});

	it('stops waiting when the widget fails', async () => {
		const captcha = new Captcha('site-key');
		const pending = captcha.tokenForSubmit();
		captcha.fail();
		await expect(pending).resolves.toBeNull();
		expect(captcha.status).toBe('error');
	});

	it('drops a spent token and asks the widget for a new one', () => {
		const captcha = new Captcha('site-key');
		const resetWidget = vi.fn();
		captcha.attach(resetWidget);
		captcha.setToken('token-3');
		captcha.reset();
		expect(captcha.token).toBe('');
		expect(captcha.status).toBe('loading');
		expect(resetWidget).toHaveBeenCalledOnce();
	});
});
