import { expect, it, vi } from 'vitest';
import { loadTurnstile } from '@/src/features/formio-v5/turnstile/loadTurnstile';

it('shares the script across callers and permits a fresh load after timeout', async () => {
  vi.useFakeTimers();
  const selector = 'script[src^="https://challenges.cloudflare.com/turnstile/v0/api.js"]';
  try {
    const loading = loadTurnstile();
    expect(loadTurnstile()).toBe(loading);
    expect(document.querySelectorAll(selector)).toHaveLength(1);
    const rejection = expect(loading).rejects.toThrow('Turnstile did not load');
    await vi.advanceTimersByTimeAsync(15_000);
    await rejection;
    expect(document.querySelector(selector)).toBeNull();

    const retry = loadTurnstile();
    window.turnstile = { render: vi.fn(), reset: vi.fn(), remove: vi.fn() };
    document.querySelector(selector)?.dispatchEvent(new Event('load'));
    await expect(retry).resolves.toBe(window.turnstile);
  } finally {
    delete window.turnstile;
    document.querySelector(selector)?.remove();
    vi.useRealTimers();
  }
});
