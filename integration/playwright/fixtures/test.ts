import { test as base, type BrowserContext, type Response } from '@playwright/test';
import { setTimeout } from 'node:timers/promises';

export { expect } from '@playwright/test';

// Leave enough quota for page bootstrap and settings requests.
const REQUEST_RESERVE = 25;

export function monitorApiQuota(context: BrowserContext, reserve = REQUEST_RESERVE) {
  const windows = new Map<string, { remaining: number; resetsAt: number }>();
  const observeResponse = (response: Response) => {
    const url = new URL(response.url());
    if (!url.pathname.includes('/api/v1/')) return;

    const headers = response.headers();
    const rateLimit = headers['ratelimit'] ?? '';
    const remaining = /\bremaining=(\d+)/.exec(rateLimit);
    const reset = /\breset=(\d+)/.exec(rateLimit);
    if (!remaining || !reset) return;

    const key = `${url.origin}:${headers['ratelimit-policy']}`;
    windows.set(key, {
      remaining: Number(remaining[1]),
      resetsAt: Date.now() + Number(reset[1]) * 1000,
    });
  };

  const waitForApiQuota = async () => {
    const resetsAt = Math.max(
      0,
      ...[...windows.values()]
        .filter((window) => window.remaining < reserve)
        .map((window) => window.resetsAt),
    );
    const delay = resetsAt + 1000 - Date.now();
    if (delay > 0) {
      console.info(`Waiting ${Math.ceil(delay / 1000)}s for the API rate limit to reset.`);
      await setTimeout(delay);
    }
  };

  context.on('response', observeResponse);
  return { waitForApiQuota, stop: () => context.off('response', observeResponse) };
}

export const test = base.extend<{ waitForApiQuota: () => Promise<void> }>({
  waitForApiQuota: [
    async ({ context }, use) => {
      const { waitForApiQuota, stop } = monitorApiQuota(context);
      try {
        await use(waitForApiQuota);
      } finally {
        stop();
        await waitForApiQuota();
      }
    },
    { auto: true, timeout: 75_000 },
  ],
});
