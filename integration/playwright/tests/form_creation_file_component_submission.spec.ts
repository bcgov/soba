import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import dictionaries from '../../../frontend/dictionaries/en.json';
import { test, expect } from '../fixtures/form_title';
import { createForm } from '../support/create_form';
import { openAuthenticatedPage } from '../support/open_authenticated_page';

type FormSchema = { components: { key: string; type: string; label: string }[] };

const surveyQuestion = 'Was this form easy to use?';

async function exportFormSchema(page: Page): Promise<FormSchema> {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: dictionaries.form.exportJson, exact: true }).click(),
  ]);
  return JSON.parse(await readFile(await download.path(), 'utf8'));
}

async function addComponent(page: Page, component: Locator, canvas: Locator) {
  const label = (await component.innerText()).trim();
  const type = await component.getAttribute('data-type');
  await test.step(`Add ${label}`, async () => {
    const bounds = await canvas.boundingBox();
    if (!bounds) throw new Error('Form builder canvas is not measurable');

    await component.dragTo(canvas, { targetPosition: { x: bounds.width / 2, y: 8 } });
    const saveComponent = page.locator('button[ref="saveButton"]');
    await expect(saveComponent).toBeVisible();
    if (type === 'address') {
      await page.locator('a[href="#provider"]').click();
      const provider = page.locator('.formio-component-provider .choices');
      await provider.click();
      await provider.getByRole('option', { name: /Open\s*Street\s*Map/i }).click();
    }
    if (type === 'survey') {
      await page.locator('a[href="#data"]').click();
      await page.locator('input[name="data[questions][0][label]"]').fill(surveyQuestion);
      await page.locator('input[name="data[values][0][label]"]').fill('Yes');
    }
    await saveComponent.click();
    await expect(saveComponent).toBeHidden();
  });
}

async function allowIdirSubmissions(page: Page) {
  const settings = dictionaries.form.settings;
  await page.getByTestId('settings-tab').click();
  const audience = page.getByTestId('accordion-form-audience');
  const toggle = audience.getByRole('button', { name: settings.audienceDrawerLabel, exact: true });
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();

  const inherit = audience.getByRole('checkbox', { name: settings.inheritWorkspaceLabel });
  await expect(inherit).toBeEnabled();
  if (await inherit.isChecked()) {
    await audience.getByText(settings.inheritWorkspaceLabel, { exact: true }).click();
  }

  const protectedMode = audience.getByRole('radio', {
    name: settings.audienceProtected,
    exact: true,
  });
  if (!(await protectedMode.isChecked())) {
    await audience.getByText(settings.audienceProtected, { exact: true }).click();
  }
  const idir = audience.getByRole('checkbox', { name: 'IDIR - MFA', exact: true });
  if (!(await idir.isChecked())) await audience.getByText('IDIR - MFA', { exact: true }).click();
  await expect(idir).toBeChecked();

  const save = audience.getByRole('button', { name: dictionaries.form.save, exact: true });
  if (await save.isEnabled()) {
    await save.click();
    await expect(page.getByText(settings.formSettingsDrawerSaveSuccessMessage)).toBeVisible();
  }
}

test('Save, publish, and submit a form with BC File Upload and every Advanced component', async ({
  page,
  title,
  waitForApiQuota,
}) => {
  test.setTimeout(150_000);

  const formName = `${title}-file-advanced`;
  await createForm({ page, title: formName });

  const canvas = page.locator('.builder-components.drag-container');
  const palette = page.locator('.builder-sidebar');
  await expect(canvas).toBeVisible({ timeout: 30_000 });

  await palette.getByRole('button', { name: 'BC Gov', exact: true }).click();
  const fileUpload = palette.locator('[data-group="bcgov"][data-type]').filter({
    hasText: 'File Upload',
  });
  await expect(fileUpload).toBeVisible();
  const fileType = await fileUpload.getAttribute('data-type');
  expect(fileType).toBeTruthy();
  await addComponent(page, fileUpload, canvas);

  await palette.getByRole('button', { name: 'Advanced', exact: true }).click();
  const advancedComponents = palette.locator('[data-group="advanced"][data-key][data-type]');
  await expect(advancedComponents.first()).toBeVisible();
  const advanced = await advancedComponents.evaluateAll((items) =>
    items.map((item) => ({
      key: item.getAttribute('data-key'),
      type: item.getAttribute('data-type'),
    })),
  );
  for (const { key } of advanced) {
    await addComponent(
      page,
      advancedComponents.and(palette.locator(`[data-key="${key}"]`)),
      canvas,
    );
  }

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Form saved successfully.', { exact: true })).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { name: formName, exact: true })).toBeVisible();
  const schema = await exportFormSchema(page);
  expect(schema.components.map(({ type }) => type).sort()).toEqual(
    ['button', fileType, ...advanced.map(({ type }) => type)].sort(),
  );

  // Keep submission access independent of the shared workspace audience.
  await allowIdirSubmissions(page);
  await page.getByTestId('designer-tab').click();
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.getByText(dictionaries.form.published, { exact: true })).toBeVisible();
  await expect(page.getByTestId('page-notice-published-version')).toBeVisible();

  await page.getByTestId('share-tab').click();
  const shareLink = page.getByTestId('share-tab-form-link');
  await expect(shareLink).toHaveAttribute('href', /\/form\/[^/]+$/);
  const submissionUrl = new URL((await shareLink.innerText()).trim(), page.url());
  await waitForApiQuota();
  await openAuthenticatedPage(page, submissionUrl.href);

  const form = page.getByTestId('submission-fill');
  await expect(form).toBeVisible();

  const fileName = 'add1.png';
  const fixture = path.join(__dirname, '..', 'fixtures', fileName);
  const [fileChooser] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: 10_000 }),
    form.getByRole('link', { name: /Browse Files/ }).click({ timeout: 10_000 }),
  ]);
  const [uploaded] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname.endsWith('/files'),
    ),
    fileChooser.setFiles(fixture),
  ]);
  expect(uploaded.ok(), `File upload returned HTTP ${uploaded.status()}`).toBe(true);
  expect(await uploaded.json()).toMatchObject({
    size: (await stat(fixture)).size,
    type: 'image/png',
  });
  const attachmentName = 'Press to open add1.png';
  await expect(form.getByRole('link', { name: attachmentName, exact: true })).toBeVisible();

  const sampleValues = {
    email: 'playwright@example.com',
    phoneNumber: '(250) 555-0142',
    url: 'https://example.com/sample',
  };
  for (const [key, value] of Object.entries(sampleValues)) {
    await form.locator(`input[name="data[${key}]"]`).fill(value);
  }
  await form.getByRole('row', { name: surveyQuestion }).getByRole('radio').check();
  await form.locator('button[name="data[submit]"]').click();
  await expect(page).toHaveURL(/\/submission\/[^/]+\/success(?:\?|$)/);
  const confirmation = page.getByTestId('submission-success');
  await expect(confirmation).toContainText(dictionaries.submission.success.message);
  await expect(confirmation.getByRole('heading', { name: formName, exact: true })).toBeVisible();
  const answers = confirmation.getByTestId('submission-view-form');
  for (const [key, value] of Object.entries(sampleValues)) {
    await expect(answers.locator(`input[name="data[${key}]"]`)).toHaveValue(value);
  }
  await expect(answers.getByRole('row', { name: surveyQuestion }).getByRole('radio')).toBeChecked();
  await expect(answers.getByRole('link', { name: attachmentName, exact: true })).toBeVisible();
});

test('Import a form from JSON and save the imported components', async ({ page, title }) => {
  test.setTimeout(90_000);

  const formName = `${title}-json-import`;
  const fixture = path.join(__dirname, '..', 'fixtures', 'test_import_form.json');
  const imported: FormSchema = JSON.parse(await readFile(fixture, 'utf8'));
  await createForm({ page, title: formName });

  const canvas = page.locator('.builder-components.drag-container');
  const fileUpload = canvas.getByText('File Upload', { exact: true });
  await expect(canvas).toBeVisible({ timeout: 30_000 });
  await expect(fileUpload).toHaveCount(0);

  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: dictionaries.form.importJson, exact: true }).click(),
  ]);
  await chooser.setFiles(fixture);
  await expect(fileUpload).toBeVisible();

  await page.getByRole('button', { name: dictionaries.form.save, exact: true }).click();
  await expect(page.getByText(dictionaries.form.saved, { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: formName, exact: true })).toBeVisible();

  const persisted = await exportFormSchema(page);
  expect(persisted.components.map(({ key, type, label }) => ({ key, type, label }))).toEqual(
    imported.components.map(({ key, type, label }) => ({ key, type, label })),
  );
});
