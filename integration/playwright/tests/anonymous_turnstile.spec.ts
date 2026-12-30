import type { Page, Route } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import labels from '../../../frontend/dictionaries/en.json';
import { test as base, expect, monitorApiQuota } from '../fixtures/test';
import { createForm } from '../support/create_form';
import { openAuthenticatedPage } from '../support/open_authenticated_page';

const script = /^https:\/\/challenges\.cloudflare\.com\/turnstile\/v0\/api\.js(?:\?|$)/;
const opens = /\/submit\/submissions\/?(?:\?|$)/;
const verification = labels.submission.turnstile;

async function makePublic(page: Page) {
  const settings = labels.form.settings;
  await page.getByTestId('settings-tab').click();
  const drawer = page.getByTestId('accordion-form-audience');
  const toggle = drawer.getByRole('button', { name: settings.audienceDrawerLabel, exact: true });
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  const inherit = drawer.getByRole('checkbox', { name: settings.inheritWorkspaceLabel });
  const loadError = drawer.getByTestId('form-settings-audience-error');
  await expect(inherit.and(drawer.locator(':enabled')).or(loadError)).toHaveCount(1, {
    timeout: 30_000,
  });
  if (await loadError.isVisible()) {
    throw new Error('Could not load audience settings: ' + (await loadError.innerText()));
  }
  await expect(inherit).toBeEnabled();
  const mode = drawer.getByRole('radio', { name: settings.audiencePublic, exact: true });
  if (await mode.isChecked()) return;
  if (await inherit.isChecked()) {
    await drawer.getByText(settings.inheritWorkspaceLabel, { exact: true }).click();
  }
  await drawer.getByText(settings.audiencePublic, { exact: true }).click();
  await expect(mode).toBeChecked();
  await drawer.getByRole('button', { name: labels.form.save, exact: true }).click();
  await page.getByTestId('confirm-modal-confirm').click();
  await expect(page.getByText(settings.formSettingsDrawerSaveSuccessMessage)).toBeVisible();
}

async function publish(page: Page) {
  const canvas = page.locator('.builder-components.drag-container');
  await expect(canvas).toBeVisible({ timeout: 30_000 });
  await page
    .locator('.builder-sidebar')
    .getByText('Text Field', { exact: true })
    .dragTo(canvas, { targetPosition: { x: 10, y: 8 } });
  await page.locator('button[ref="saveButton"]').click();
  await page.getByRole('button', { name: labels.form.save, exact: true }).click();
  await expect(page.getByText('Form saved successfully.', { exact: true })).toBeVisible();
  await page.reload();
  await makePublic(page);
  await page.getByTestId('designer-tab').click();
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.getByTestId('page-notice-published-version')).toBeVisible();
  await page.getByTestId('share-tab').click();
  const link = page.getByTestId('share-tab-form-link');
  await expect(link).toHaveAttribute('href', /\/form\/[^/]+$/);
  return new URL((await link.innerText()).trim(), page.url()).href;
}

// The management suite needs its shared form to stay protected. Only expose this run's own form.
const test = base.extend<object, { publicUrl: string }>({
  publicUrl: [
    async ({ browser }, use, worker) => {
      const { baseURL, storageState } = worker.project.use;
      if (!baseURL || !storageState) throw new Error('The staff setup project is required');
      const staff = await browser.newPage({ baseURL, storageState });
      staff.setDefaultTimeout(30_000);
      // The staff browser is outside the per-test quota fixture. Reserve room for
      // the anonymous page loads and opens before handing over the published URL.
      const quota = monitorApiQuota(staff.context(), 45);
      const title = 'turnstile-' + randomUUID();
      try {
        await createForm({ page: staff, title });
        try {
          const url = await publish(staff);
          await quota.waitForApiQuota();
          await use(url);
        } finally {
          await openAuthenticatedPage(staff, baseURL.replace(/\/$/, '') + '/forms');
          await staff.getByTestId('search-forms-text').getByRole('textbox').fill(title);
          await staff
            .getByRole('button', { name: labels.form.deleteTitle + ': ' + title, exact: true })
            .click();
          await expect(staff.getByTestId('confirm-modal-message')).toContainText(title);
          await staff.getByTestId('confirm-modal-confirm').click();
          await expect(staff.getByText(labels.form.deleteSuccess, { exact: true })).toBeVisible();
        }
      } finally {
        quota.stop();
        await staff.close();
      }
    },
    { scope: 'worker', timeout: 150_000 },
  ],
});

async function openAnonymousForm(page: Page, publicUrl: string) {
  const formId = new URL(publicUrl).pathname.split('/').pop();
  // Local developers may be exercising the forced checkbox. Keep their backend and
  // manual browser unchanged while using Cloudflare's visible always-pass test widget.
  if (['localhost', '127.0.0.1'].includes(new URL(publicUrl).hostname)) {
    await page.route('**/submit/forms/' + formId, async (route) => {
      const request = route.request();
      if (
        request.method() !== 'GET' ||
        !['localhost', '127.0.0.1'].includes(new URL(request.url()).hostname)
      ) {
        return route.continue();
      }
      const response = await route.fetch();
      if (!response.ok()) return route.fulfill({ response });
      const facts = await response.json();
      if (facts.turnstile?.siteKey !== '3x00000000000000000000FF') {
        return route.fulfill({ response });
      }
      facts.turnstile.siteKey = '1x00000000000000000000AA';
      await route.fulfill({ response, json: facts });
    });
  }
  const [response] = await Promise.all([
    page.waitForResponse(
      (res) =>
        res.request().method() === 'GET' &&
        new URL(res.url()).pathname.endsWith('/submit/forms/' + formId),
    ),
    page.goto(publicUrl, { waitUntil: 'domcontentloaded' }),
  ]);
  expect(response.status(), 'Anonymous form facts at ' + response.url()).toBe(200);
  const facts = await response.json();
  const target = new URL(publicUrl).origin + ' via ' + new URL(response.url()).origin;
  expect(
    'turnstile' in facts,
    'Missing turnstile field at ' + target + '. Check that the backend includes this branch.',
  ).toBe(true);
  expect(
    Boolean(facts.turnstile?.siteKey),
    'No Turnstile site key for anonymous visitors at ' +
      target +
      '. Check the deployed feature status, public provider and widget configuration.',
  ).toBe(true);
}

async function fillAndSubmit(page: Page) {
  const form = page.getByTestId('submission-fill');
  await form.locator('input[name="data[textField]"]').fill('Turnstile test');
  await form.locator('button[name="data[submit]"]').click();
}

test.describe('Anonymous Turnstile', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('gates the form until verification succeeds', async ({ page, publicUrl }) => {
    // Hold the real script so even the always-pass key cannot race the modal assertion.
    let release!: (route: Route) => void;
    const intercepted = new Promise<Route>((resolve) => {
      release = resolve;
    });
    await page.route(script, (route) => release(route), { times: 1 });
    await openAnonymousForm(page, publicUrl);
    const modal = page.getByRole('dialog', { name: verification.title });
    await expect(modal.getByTestId('turnstile-widget')).toBeAttached();
    await expect(modal).toBeVisible();
    await expect(page.getByTestId('submission-fill')).toHaveCount(0);
    await (await intercepted).continue();
    await expect(page.getByTestId('submission-fill')).toBeVisible();
    await expect(modal).toBeHidden();
  });

  test('opens once with a token and confirms without another challenge', async ({
    page,
    publicUrl,
  }) => {
    const attempts: boolean[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && opens.test(request.url())) {
        attempts.push(Boolean(request.postDataJSON().turnstileToken));
      }
    });
    await openAnonymousForm(page, publicUrl);
    await expect(page.getByTestId('submission-fill')).toBeVisible();
    await page.evaluate(() => {
      const dialog = document.querySelector('[data-testid="turnstile-widget"]')?.closest('dialog');
      if (!dialog || dialog.open) throw new Error('Expected a closed verification dialog');
      new MutationObserver(() => {
        document.documentElement.dataset.challengeReopened = 'yes';
      }).observe(dialog, { attributes: true, attributeFilter: ['open'] });
    });
    await fillAndSubmit(page);
    await expect(page.getByTestId('submission-success')).toBeVisible();
    expect(attempts).toEqual([true]);
    await expect(page.locator('html')).not.toHaveAttribute('data-challenge-reopened', 'yes');
  });

  test('rejects a missing token on both the initial open and retry', async ({
    page,
    publicUrl,
  }) => {
    const statuses: number[] = [];
    await page.route(opens, async (route) => {
      const request = route.request();
      if (request.method() !== 'POST') return route.continue();
      const body = request.postDataJSON();
      delete body.turnstileToken;
      await route.continue({ postData: JSON.stringify(body) });
    });
    page.on('response', (response) => {
      if (response.request().method() === 'POST' && opens.test(response.url()))
        statuses.push(response.status());
    });
    await openAnonymousForm(page, publicUrl);
    await fillAndSubmit(page);
    await expect(page.getByTestId('submission-fill-render-error')).toContainText(
      labels.apiErrors.turnstile_required,
    );
    expect(statuses).toEqual([403, 403]);
  });

  test('recovers after the verification script fails to load', async ({ page, publicUrl }) => {
    await page.route(script, (route) => route.abort(), { times: 1 });
    await openAnonymousForm(page, publicUrl);
    const modal = page.getByRole('dialog', { name: verification.title });
    await expect(modal.getByRole('alert')).toContainText(verification.error);
    await expect(page.getByTestId('submission-fill')).toHaveCount(0);
    await modal.getByRole('button', { name: verification.retry }).click();
    await expect(page.getByTestId('submission-fill')).toBeVisible();
    await expect(modal).toBeHidden();
  });

  test('loads the verification script just once through confirmation', async ({
    page,
    publicUrl,
  }) => {
    let loads = 0;
    page.on('request', (request) => {
      if (script.test(request.url())) loads++;
    });
    await openAnonymousForm(page, publicUrl);
    await fillAndSubmit(page);
    await expect(page.getByTestId('submission-success')).toBeVisible();
    expect(loads).toBe(1);
  });
});

test('signed-in staff can open the same form without Cloudflare', async ({ page, publicUrl }) => {
  let requests = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).hostname === 'challenges.cloudflare.com') requests++;
  });
  await openAuthenticatedPage(page, publicUrl);
  await expect(page.getByTestId('submission-fill')).toBeVisible();
  await expect(page.getByTestId('turnstile-widget')).toHaveCount(0);
  expect(requests).toBe(0);
});
