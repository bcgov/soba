import { test as setup } from '../fixtures/test';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { gotoWithRetry } from '../support/open_authenticated_page';
import { login } from '../support/soba_login';

const authFile = path.resolve(__dirname, '../support/user.json');
const TOTP_WINDOW_MS = 30_000;

setup('authenticate', async ({ page }, testInfo) => {
  if (testInfo.retry > 0) {
    // Azure accepts each TOTP code once; wait for the next 30 s window before retrying.
    const waitMs = TOTP_WINDOW_MS - (Date.now() % TOTP_WINDOW_MS) + 1_000;
    testInfo.setTimeout(testInfo.timeout + waitMs);
    await setTimeout(waitMs);
  }
  await gotoWithRetry(page, '');
  await login(page);

  fs.mkdirSync(path.dirname(authFile), { recursive: true });

  // Save cookies, localStorage, etc.
  await page.context().storageState({ path: authFile });
});
