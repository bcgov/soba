import { errors, expect, type Page } from '@playwright/test';
import { setTimeout } from 'node:timers/promises';

const REFUSED_RETRY_DELAY_MS = 2_000;

export async function openAuthenticatedPage(page: Page, url: string) {
  const userMenu = page.getByTestId('user-dropdown');
  const navigate = async () => {
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded' });
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes('net::ERR_CONNECTION_REFUSED')) {
        throw error;
      }

      console.warn(`Connection refused at ${url}. Retrying in ${REFUSED_RETRY_DELAY_MS} ms.`);
      await setTimeout(REFUSED_RETRY_DELAY_MS);
      await page.goto(url, { waitUntil: 'domcontentloaded' });
    }
  };

  await navigate();

  try {
    await userMenu.waitFor({ state: 'visible', timeout: 15_000 });
  } catch (error) {
    if (!(error instanceof errors.TimeoutError)) throw error;

    // Restart the silent Keycloak sign-in if it stalled during page bootstrap.
    await navigate();
    await expect(userMenu).toBeVisible({ timeout: 20_000 });
  }
}
