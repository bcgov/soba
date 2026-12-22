import { errors, expect, type Page } from '@playwright/test';
import { setTimeout } from 'node:timers/promises';

const REFUSED_RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 8_000] as const;

type GotoOptions = Parameters<Page['goto']>[1];

export async function gotoWithRetry(page: Page, url: string, options?: GotoOptions): Promise<void> {
  const attempt = async (retryIndex: number): Promise<void> => {
    try {
      await page.goto(url, options);
    } catch (error) {
      if (
        retryIndex >= REFUSED_RETRY_DELAYS_MS.length ||
        !(error instanceof Error) ||
        !error.message.includes('net::ERR_CONNECTION_REFUSED')
      ) {
        throw error;
      }

      const delayMs = REFUSED_RETRY_DELAYS_MS[retryIndex];
      console.warn(
        `Connection refused at ${url || 'baseURL'} (attempt ${retryIndex + 1}/${REFUSED_RETRY_DELAYS_MS.length + 1}); retrying in ${delayMs}ms`,
      );
      await setTimeout(delayMs);
      return attempt(retryIndex + 1);
    }
  };

  await attempt(0);
}

export async function openAuthenticatedPage(page: Page, url: string): Promise<void> {
  const userMenu = page.getByTestId('user-dropdown');
  await gotoWithRetry(page, url, { waitUntil: 'domcontentloaded' });

  try {
    await userMenu.waitFor({ state: 'visible', timeout: 15_000 });
  } catch (error) {
    if (!(error instanceof errors.TimeoutError)) throw error;

    // Restart the silent Keycloak sign-in if it stalled during page bootstrap.
    await gotoWithRetry(page, url, { waitUntil: 'domcontentloaded' });
    await expect(userMenu).toBeVisible({ timeout: 20_000 });
  }
}
