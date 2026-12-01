import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from '@playwright/test';
import dictionaries from '../../../frontend/dictionaries/en.json';
import { test, expect } from '../fixtures/form_setup';
import { openAuthenticatedPage } from '../support/open_authenticated_page';

const templates = dictionaries.form.templates;
const apiKeys = dictionaries.apiKeys;

async function openDrawer(page: Page, id: string, label: string) {
  const settings = page.getByTestId('settings-tab');
  await settings.click();
  await expect(settings).toHaveAttribute('aria-selected', 'true');
  const drawer = page.getByTestId(`accordion-${id}`);
  const toggle = drawer.getByRole('button', { name: label, exact: true });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  return drawer;
}

test.beforeEach(async ({ page, formUrl, title, workspaceName }) => {
  await openAuthenticatedPage(page, formUrl);
  await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
  await expect(page.getByText(`Workspace: ${workspaceName}`, { exact: true })).toBeVisible();
});

test('User can validate, upload, download, and delete a CDOGS template', async ({ page }) => {
  test.setTimeout(60_000);
  const drawer = await openDrawer(page, 'document-templates', templates.drawerLabel);
  const table = drawer.getByRole('table', { name: templates.drawerLabel, exact: true });
  const type = drawer.getByTestId('template-type-select').getByRole('button');
  const version = drawer.getByTestId('template-version-select').getByRole('button');
  const file = drawer.getByTestId('template-file-input');
  const upload = drawer.getByRole('button', { name: templates.upload, exact: true });
  const filename = 'test.docx';
  const templatePath = path.resolve(__dirname, '../fixtures', filename);
  const templateName = `E2E CDOGS ${randomUUID().slice(0, 8)}`;

  await expect(table.getByText(templates.empty, { exact: true })).toBeVisible();
  await expect(type).toContainText(templates.types.cdogs);
  await expect(version).toContainText(/v\d+ \(published\)/i);
  const [versionLabel] = (await version.innerText()).trim().split(/\s+/);
  await expect(file).toHaveAttribute('accept', /\.docx/);
  await expect(upload).toBeDisabled();
  await file.setInputFiles({
    name: 'not-a-template.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Unsupported template file type'),
  });
  await upload.click();
  await expect(page.getByText(templates.uploadWrongType, { exact: true })).toBeVisible();
  await expect(table.getByText(templates.empty, { exact: true })).toBeVisible();

  await drawer.getByRole('textbox', { name: templates.nameLabel }).fill(templateName);
  await file.setInputFiles(templatePath);
  const downloadLabel = `${templates.download} ${templateName} ${versionLabel}`;
  const row = table.getByRole('row').filter({
    has: page.getByRole('button', { name: downloadLabel, exact: true }),
  });
  try {
    await upload.click();
    await expect(page.getByText(templates.uploadSuccess, { exact: true })).toBeVisible();
    await expect(row.getByRole('cell', { name: templates.types.cdogs, exact: true })).toBeVisible();
    await expect(row.getByRole('cell', { name: filename, exact: true })).toBeVisible();
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 15_000 }),
      row.getByRole('button', { name: downloadLabel, exact: true }).click(),
    ]);
    expect(download.suggestedFilename()).toBe(filename);
    const [downloadedFile, originalFile] = await Promise.all([
      readFile(await download.path()),
      readFile(templatePath),
    ]);
    expect(downloadedFile.equals(originalFile)).toBe(true);
  } finally {
    if (await row.isVisible()) {
      await row
        .getByRole('button', {
          name: `${templates.delete} ${templateName} ${versionLabel}`,
          exact: true,
        })
        .click();
      const dialog = page.getByRole('dialog', { name: templates.deleteTitle, exact: true });
      await dialog.getByTestId('confirm-modal-confirm').click();
      await expect(page.getByText(templates.deleteSuccess, { exact: true })).toBeVisible();
      await expect(row).toHaveCount(0);
    }
  }
});

test('User can validate, generate, save, and delete a form API key', async ({ page, formUrl }) => {
  const formId = new URL(formUrl).pathname.split('/').pop();
  const keysPath = `/design/forms/${formId}/settings/api-keys`;
  const label = 'E2E form API key';
  const notes = 'Generated during Playwright validation';
  const updatedNotes = 'Updated during Playwright validation';
  const secret = 'playwright-test-key';
  const id = randomUUID();
  const now = new Date().toISOString();
  const initial = { label, notes, types: ['api'] };
  const metadata = {
    id,
    scope: 'form',
    status: 'active',
    createdAt: now,
    updatedAt: now,
    rotatedAt: null,
  };
  let credential: (typeof metadata & typeof initial) | undefined;

  // The gateway retains a consumer after key deletion. Exercise the UI with a fake issuer response.
  await page.route(
    (url) => url.pathname.endsWith(keysPath),
    async (route) => {
      if (route.request().method() === 'POST') {
        expect(route.request().postDataJSON()).toEqual(initial);
        credential = { ...metadata, ...initial };
        await route.fulfill({ status: 201, json: { credential, apiKey: secret } });
      } else {
        const items = credential ? [credential] : [];
        await route.fulfill({
          json: {
            available: true,
            items,
            page: { offset: 0, limit: 10, total: items.length },
            filters: {},
            sort: 'createdAt:desc',
          },
        });
      }
    },
  );
  await page.route(
    (url) => url.pathname.endsWith(`${keysPath}/${id}`),
    async (route) => {
      if (route.request().method() === 'PATCH') {
        const updated = { ...initial, notes: updatedNotes };
        expect(route.request().postDataJSON()).toEqual(updated);
        credential = { ...metadata, ...updated };
        await route.fulfill({ json: credential });
      } else if (route.request().method() === 'DELETE') {
        credential = undefined;
        await route.fulfill({ status: 204 });
      } else {
        await route.fulfill({ status: 405 });
      }
    },
  );

  const drawer = await openDrawer(page, 'form-api-keys', apiKeys.heading);
  await expect(drawer.getByText(apiKeys.formScope, { exact: true })).toBeVisible();
  await expect(drawer.getByText(apiKeys.empty, { exact: true })).toBeVisible();
  await drawer.getByTestId('api-key-add').click();
  const generate = drawer.getByTestId('api-key-generate');
  const save = drawer.getByTestId('api-key-save');
  const notesField = drawer.getByTestId('api-key-notes').getByRole('textbox');
  const apiType = drawer.getByRole('checkbox', { name: apiKeys.apiAccess, exact: true });
  await expect(generate).toBeDisabled();
  await expect(save).toBeDisabled();
  await drawer.getByTestId('api-key-label').getByRole('textbox').fill(label);
  await notesField.fill(notes);
  await expect(generate).toBeDisabled();
  await drawer.getByTestId('api-key-type-api').click();
  await expect(apiType).toBeChecked();
  await expect(generate).toBeEnabled();
  await generate.click();

  const keyDialog = page.getByRole('dialog', { name: apiKeys.secretTitle, exact: true });
  await expect(keyDialog.getByText(apiKeys.onceTitle, { exact: true })).toBeVisible();
  await expect(keyDialog.getByRole('textbox', { name: apiKeys.yourKey, exact: true })).toHaveValue(
    secret,
  );
  await keyDialog.getByTestId('api-key-done').click();
  await expect(keyDialog).toHaveCount(0);
  await notesField.fill(updatedNotes);
  await save.click();
  await expect(page.getByText(apiKeys.saveSuccess, { exact: true })).toBeVisible();
  await expect(notesField).toHaveCount(0);
  await expect(drawer.getByTestId('api-key-secret')).toHaveCount(0);

  const row = drawer
    .getByRole('row')
    .filter({ has: page.getByRole('cell', { name: label, exact: true }) });
  for (const value of [
    updatedNotes,
    apiKeys.apiAccess,
    apiKeys.scopeForm,
    apiKeys.statuses.active,
  ]) {
    await expect(row.getByRole('cell', { name: value, exact: true })).toBeVisible();
  }
  await row.getByRole('button', { name: `${apiKeys.delete}: ${label}`, exact: true }).click();
  const deleteDialog = page.getByRole('dialog', { name: apiKeys.deleteConfirmTitle, exact: true });
  await deleteDialog.getByTestId('confirm-modal-confirm').click();
  await expect(page.getByText(apiKeys.deleteSuccess, { exact: true })).toBeVisible();
  await expect(row).toHaveCount(0);
  await expect(drawer.getByText(apiKeys.empty, { exact: true })).toBeVisible();
});
