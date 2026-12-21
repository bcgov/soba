import { dragComponentToCanvas } from '../support/drag_component_to_canvas';
import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/form_setup';
import dictionaries from '../../../frontend/dictionaries/en.json';
import { writeFile } from 'node:fs/promises';
import { formSetupFile } from '../support/form_setup_data';
import { openAuthenticatedPage } from '../support/open_authenticated_page';

const settingsLabels = dictionaries.form.settings;

async function openSettingsDrawer(page: Page, id: string, label: string) {
  const settingsTab = page.getByTestId('settings-tab');
  await settingsTab.click();
  await expect(settingsTab).toHaveAttribute('aria-selected', 'true');

  const drawer = page.getByTestId(`accordion-${id}`);
  const toggle = drawer.getByRole('button', { name: label, exact: true });
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  return drawer;
}

async function mockInheritedFormSetting<T>(page: Page, key: string, workspace: T) {
  await page.route(`**/design/forms/*/settings/${key}`, async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }
    await route.fulfill({
      json: { inherit: true, workspace, own: null, effective: workspace, version: 1 },
    });
  });
}

test.beforeEach(async ({ page, baseURL, title, workspaceName }) => {
  if (!baseURL) throw new Error('Playwright baseURL must be configured');
  await openAuthenticatedPage(page, `${baseURL.replace(/\/$/, '')}/forms`);
  await expect(page).toHaveURL(/\/forms(?:\?|$)/);
  await expect(page.getByRole('table', { name: 'Forms', exact: true })).toBeVisible();

  // Reuse the form name saved by form_creation.spec.ts through the shared fixture.
  const search = page.getByTestId('search-forms-text').getByRole('textbox', { name: 'Search' });
  await search.fill(title);
  await page.getByText(title, { exact: true }).click();
  await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
  await expect(page.getByText(`Workspace: ${workspaceName}`, { exact: true })).toBeVisible();
});

test('User can validate all form settings panels and save its audience', async ({
  page,
  title,
}) => {
  const settingsTab = page.getByTestId('settings-tab');
  await expect(settingsTab).toBeEnabled();
  await settingsTab.click();
  await expect(settingsTab).toHaveAttribute('aria-selected', 'true');

  const formSettingsDrawer = page.getByTestId('accordion-form-settings');
  const formSettingsToggle = formSettingsDrawer.getByRole('button', {
    name: dictionaries.form.settings.formSettingsDrawerLabel,
    exact: true,
  });
  await expect(formSettingsToggle).toBeVisible();
  if ((await formSettingsToggle.getAttribute('aria-expanded')) !== 'true') {
    await formSettingsToggle.click();
  }
  await expect(formSettingsToggle).toHaveAttribute('aria-expanded', 'true');

  const formName = formSettingsDrawer.getByTestId('form-settings-name').getByRole('textbox');
  const description = formSettingsDrawer.getByRole('textbox', {
    name: dictionaries.form.descriptionLabel,
    exact: true,
  });
  await expect(formName).toBeVisible();
  await expect(formName).toHaveValue(title);
  await expect(formName).toBeEditable();
  await expect(formName).toHaveAttribute('required', '');
  await expect(description).toBeVisible();
  await expect(description).toBeEditable();
  await expect(
    formSettingsDrawer.getByRole('button', { name: 'Save', exact: true }),
  ).toBeDisabled();
  await expect(
    formSettingsDrawer.getByRole('button', { name: 'Cancel', exact: true }),
  ).toBeEnabled();

  await formSettingsToggle.click();
  await expect(formSettingsToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(formName).not.toBeVisible();
  await expect(description).not.toBeVisible();
  await formSettingsToggle.click();
  await expect(formSettingsToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(formName).toHaveValue(title);

  const profileDrawer = page.getByTestId('accordion-form-profile');
  const profileToggle = profileDrawer.getByRole('button', {
    name: dictionaries.form.settings.profileDrawerLabel,
    exact: true,
  });
  await expect(profileToggle).toBeVisible();
  await profileToggle.click();
  await expect(profileToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(formSettingsToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(formName).not.toBeVisible();
  await expect(
    profileDrawer.getByText(dictionaries.form.settings.profileDrawerInfo, { exact: true }),
  ).toBeVisible();
  const organization = profileDrawer.getByTestId('form-profile-org');
  const useCase = profileDrawer.getByTestId('form-profile-use-case');
  for (const field of [organization, useCase]) {
    await expect(field).toBeVisible();
    await expect(field.getByRole('button')).toBeEnabled();
  }
  await expect(profileDrawer.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
  await expect(profileDrawer.getByRole('button', { name: 'Cancel', exact: true })).toBeEnabled();

  await profileToggle.click();
  await expect(profileToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(organization).not.toBeVisible();
  await expect(useCase).not.toBeVisible();
  await profileToggle.click();
  await expect(profileToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(organization).toBeVisible();
  await expect(useCase).toBeVisible();

  const audienceDrawer = page.getByTestId('accordion-form-audience');
  const audienceToggle = audienceDrawer.getByRole('button', { name: 'Form Audience', exact: true });
  await expect(audienceToggle).toBeVisible();
  if ((await audienceToggle.getAttribute('aria-expanded')) !== 'true') {
    await audienceToggle.click();
  }
  await expect(audienceToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(profileToggle).toHaveAttribute('aria-expanded', 'false');

  const inheritCheckbox = audienceDrawer.getByRole('checkbox', {
    name: dictionaries.form.settings.inheritWorkspaceLabel,
    exact: true,
  });
  const saveButton = audienceDrawer.getByRole('button', { name: 'Save', exact: true });
  const saveSuccessToast = page.getByText(
    dictionaries.form.settings.formSettingsDrawerSaveSuccessMessage,
    { exact: true },
  );
  await expect(inheritCheckbox).toBeEnabled();
  // A failed attempt may have saved the override; reset to inherited before validating.
  if (!(await inheritCheckbox.isChecked())) {
    await audienceDrawer
      .getByText(dictionaries.form.settings.inheritWorkspaceLabel, { exact: true })
      .click();
    await expect(inheritCheckbox).toBeChecked();
    await expect(saveButton).toBeEnabled();
    await saveButton.click();
    await expect(saveSuccessToast).toBeVisible();
    await expect(saveSuccessToast).toBeHidden();
  }
  await expect(inheritCheckbox).toBeChecked();

  const audienceModes = audienceDrawer.getByRole('radiogroup', {
    name: 'Who can submit',
    exact: true,
  });
  await expect(audienceModes.getByRole('radio')).toHaveCount(3);
  for (const name of ['Public', 'Protected', 'Members only']) {
    const radio = audienceModes.getByRole('radio', { name, exact: true });
    await expect(radio).toBeDisabled();
    await expect(radio).toBeChecked({ checked: name === 'Protected' });
  }

  const allowedLogins = audienceDrawer.getByRole('group', { name: 'Allowed logins', exact: true });
  const loginNames = ['BCeID Business', 'IDIR - MFA'];
  await expect(allowedLogins.getByRole('checkbox')).toHaveCount(loginNames.length);
  for (const name of loginNames) {
    await expect(allowedLogins.getByRole('checkbox', { name, exact: true })).toBeDisabled();
  }
  await expect(saveButton).toBeDisabled();

  await audienceDrawer
    .getByText(dictionaries.form.settings.inheritWorkspaceLabel, { exact: true })
    .click();
  await expect(inheritCheckbox).not.toBeChecked();
  for (const name of loginNames) {
    const checkbox = allowedLogins.getByRole('checkbox', { name, exact: true });
    await expect(checkbox).toBeEnabled();
    if (await checkbox.isChecked()) {
      await allowedLogins.getByText(name, { exact: true }).click();
    }
    await expect(checkbox).not.toBeChecked();
  }
  const loginError = allowedLogins.getByText('Select at least one login.', { exact: true });
  await expect(loginError).toBeVisible();
  await expect(saveButton).toBeDisabled();

  const idirMfaCheckbox = allowedLogins.getByRole('checkbox', { name: 'IDIR - MFA', exact: true });
  await allowedLogins.getByText('IDIR - MFA', { exact: true }).click();
  await expect(idirMfaCheckbox).toBeChecked();
  await expect(loginError).not.toBeVisible();
  await expect(saveButton).toBeEnabled();
  await saveButton.click();
  await expect(saveSuccessToast).toBeVisible();
  await expect(inheritCheckbox).not.toBeChecked();
  await expect(idirMfaCheckbox).toBeChecked();
  await expect(
    allowedLogins.getByRole('checkbox', { name: 'BCeID Business', exact: true }),
  ).not.toBeChecked();
  await expect(saveButton).toBeDisabled();

  const submitterDrawer = page.getByTestId('accordion-submitter-settings');
  const submitterToggle = submitterDrawer.getByRole('button', {
    name: dictionaries.form.settings.submitterSettingsDrawerLabel,
    exact: true,
  });
  await expect(submitterToggle).toBeVisible();
  await submitterToggle.click();
  await expect(submitterToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(audienceToggle).toHaveAttribute('aria-expanded', 'false');

  const submitterInherit = submitterDrawer.getByRole('checkbox', {
    name: dictionaries.form.settings.inheritWorkspaceLabel,
    exact: true,
  });
  const allowDrafts = submitterDrawer.getByRole('checkbox', {
    name: dictionaries.form.settings.allowSubmitterDraftsLabel,
    exact: true,
  });
  await expect(submitterInherit).toBeChecked();
  await expect(submitterInherit).toBeEnabled();
  await expect(allowDrafts).toBeDisabled();
  const inheritedDrafts = await allowDrafts.isChecked();
  const submitterSave = submitterDrawer.getByRole('button', { name: 'Save', exact: true });
  const submitterCancel = submitterDrawer.getByRole('button', { name: 'Cancel', exact: true });
  await expect(submitterSave).toBeDisabled();
  await expect(submitterCancel).toBeEnabled();

  await submitterDrawer
    .getByText(dictionaries.form.settings.inheritWorkspaceLabel, { exact: true })
    .click();
  await expect(submitterInherit).not.toBeChecked();
  await expect(allowDrafts).toBeEnabled();
  await submitterDrawer
    .getByText(dictionaries.form.settings.allowSubmitterDraftsLabel, { exact: true })
    .click();
  await expect(allowDrafts).toBeChecked({ checked: !inheritedDrafts });
  await expect(submitterSave).toBeEnabled();
  await submitterCancel.click();
  await expect(submitterInherit).toBeChecked();
  await expect(allowDrafts).toBeChecked({ checked: inheritedDrafts });
  await expect(allowDrafts).toBeDisabled();
  await expect(submitterSave).toBeDisabled();

  await submitterToggle.click();
  await expect(submitterToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(submitterInherit).not.toBeVisible();
  await expect(allowDrafts).not.toBeVisible();
  await submitterToggle.click();
  await expect(submitterToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(submitterInherit).toBeChecked();

  const templatesDrawer = page.getByTestId('accordion-document-templates');
  const templatesText = dictionaries.form.templates;
  const templatesToggle = templatesDrawer.getByRole('button', {
    name: templatesText.drawerLabel,
    exact: true,
  });
  await expect(templatesToggle).toBeVisible();
  await templatesToggle.click();
  await expect(templatesToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(submitterToggle).toHaveAttribute('aria-expanded', 'false');

  const templatesTable = templatesDrawer.getByRole('table', {
    name: templatesText.drawerLabel,
    exact: true,
  });
  await expect(templatesTable).toBeVisible();
  for (const name of [
    templatesText.nameColumn,
    templatesText.typeColumn,
    templatesText.versionColumn,
    templatesText.fileColumn,
    templatesText.sizeColumn,
    templatesText.updatedColumn,
    templatesText.actionsColumn,
  ]) {
    await expect(templatesTable.getByRole('columnheader', { name, exact: true })).toBeVisible();
  }
  await expect(templatesTable.getByText(templatesText.empty, { exact: true })).toBeVisible();

  const templateType = templatesDrawer.getByTestId('template-type-select');
  const noTemplateTypes = templatesDrawer.getByTestId('template-no-types');
  await expect(templateType.or(noTemplateTypes)).toBeVisible();
  if (await noTemplateTypes.isVisible()) {
    await expect(noTemplateTypes).toContainText(templatesText.noTypes);
    await expect(templatesDrawer.getByTestId('template-upload-button')).toHaveCount(0);
  } else {
    await expect(templateType.getByRole('button')).toBeEnabled();
    await expect(
      templatesDrawer.getByTestId('template-version-select').getByRole('button'),
    ).toBeEnabled();
    const templateFile = templatesDrawer.getByTestId('template-file-input');
    await expect(templateFile).toBeVisible();
    await expect(templateFile).toBeEnabled();
    await expect(templateFile).toHaveAttribute('type', 'file');
    await expect(templateFile).toHaveValue('');
    const templateName = templatesDrawer.getByTestId('template-name-field').getByRole('textbox');
    await expect(templateName).toBeEditable();
    await expect(templateName).toHaveValue('');
    await expect(templatesDrawer.getByTestId('template-accepted-types')).toBeVisible();
    await expect(templatesDrawer.getByTestId('template-upload-button')).toBeDisabled();
  }

  await templatesToggle.click();
  await expect(templatesToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(templatesTable).not.toBeVisible();
  await templatesToggle.click();
  await expect(templatesToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(templatesTable).toBeVisible();
  await expect(templatesTable.getByText(templatesText.empty, { exact: true })).toBeVisible();
});

test('User can save a form draft setting override and restore workspace inheritance', async ({
  page,
}) => {
  test.setTimeout(60_000);
  const openDrawer = () =>
    openSettingsDrawer(page, 'submitter-settings', settingsLabels.submitterSettingsDrawerLabel);
  const drawer = await openDrawer();
  const inherit = drawer.getByRole('checkbox', {
    name: settingsLabels.inheritWorkspaceLabel,
    exact: true,
  });
  const allowDrafts = drawer.getByRole('checkbox', {
    name: settingsLabels.allowSubmitterDraftsLabel,
    exact: true,
  });
  const inheritLabel = drawer.getByText(settingsLabels.inheritWorkspaceLabel, { exact: true });
  const draftsLabel = drawer.getByText(settingsLabels.allowSubmitterDraftsLabel, { exact: true });
  const save = drawer.getByTestId('form-settings-submitter-settings-save');
  const saved = page.getByText(settingsLabels.formSettingsDrawerSaveSuccessMessage, {
    exact: true,
  });

  await expect(inherit).toBeEnabled();
  await expect(inherit).toBeChecked();
  await expect(allowDrafts).toBeDisabled();
  const inheritedDrafts = await allowDrafts.isChecked();

  await inheritLabel.click();
  await expect(allowDrafts).toBeEnabled();
  await expect(allowDrafts).toBeChecked({ checked: inheritedDrafts });
  await draftsLabel.click();
  await expect(allowDrafts).toBeChecked({ checked: !inheritedDrafts });
  await expect(save).toBeEnabled();

  try {
    await save.click();
    await expect(saved).toBeVisible();

    await page.reload();
    await openDrawer();
    await expect(inherit).toBeEnabled();
    await expect(inherit).not.toBeChecked();
    await expect(allowDrafts).toBeEnabled();
    await expect(allowDrafts).toBeChecked({ checked: !inheritedDrafts });
    await expect(save).toBeDisabled();
  } finally {
    await page.reload();
    await openDrawer();
    await expect(inherit).toBeEnabled();
    if (!(await inherit.isChecked())) {
      await inheritLabel.click();
      await save.click();
      await expect(saved).toBeVisible();
    }
    await expect(inherit).toBeChecked();
    await expect(allowDrafts).toBeDisabled();
    await expect(allowDrafts).toBeChecked({ checked: inheritedDrafts });
    await expect(save).toBeDisabled();
  }
});

test('User sees draft settings disabled for a public form', async ({ page }) => {
  await mockInheritedFormSetting(page, 'audience', { mode: 'public', idps: [] });

  const drawer = await openSettingsDrawer(
    page,
    'submitter-settings',
    settingsLabels.submitterSettingsDrawerLabel,
  );
  await expect(
    drawer.getByText(settingsLabels.allowSubmitterDraftsPublicNote, { exact: true }),
  ).toBeVisible();
  await expect(
    drawer.getByRole('checkbox', { name: settingsLabels.inheritWorkspaceLabel, exact: true }),
  ).toBeDisabled();
  await expect(
    drawer.getByRole('checkbox', { name: settingsLabels.allowSubmitterDraftsLabel, exact: true }),
  ).toBeDisabled();
  await expect(drawer.getByTestId('form-settings-submitter-settings-save')).toBeDisabled();
});

test('User can save review settings overrides and restore workspace inheritance', async ({
  page,
  waitForApiQuota,
}) => {
  test.setTimeout(150_000);
  const formUrl = page.url();
  const openDrawer = () =>
    openSettingsDrawer(page, 'review-settings', settingsLabels.reviewSettingsDrawerLabel);
  const drawer = await openDrawer();
  const inherit = drawer.getByRole('checkbox', {
    name: settingsLabels.inheritWorkspaceLabel,
    exact: true,
  });
  const inheritLabel = drawer.getByText(settingsLabels.inheritWorkspaceLabel, { exact: true });
  const save = drawer.getByTestId('form-settings-review-settings-save');
  const saved = page.getByText(settingsLabels.formSettingsDrawerSaveSuccessMessage, {
    exact: true,
  });

  await expect(inherit).toBeEnabled();
  await expect(inherit).toBeChecked();
  await expect(save).toBeDisabled();
  const options = await Promise.all(
    [settingsLabels.allowStatusUpdatesLabel, settingsLabels.allowSubmitterRevisionLabel].map(
      async (name) => {
        const checkbox = drawer.getByRole('checkbox', { name, exact: true });
        await expect(checkbox).toBeDisabled();
        return { name, checkbox, inherited: await checkbox.isChecked() };
      },
    ),
  );

  await inheritLabel.click();
  await expect(inherit).not.toBeChecked();
  for (const { name, checkbox, inherited } of options) {
    await expect(checkbox).toBeEnabled();
    await expect(checkbox).toBeChecked({ checked: inherited });
    await drawer.getByText(name, { exact: true }).click();
    await expect(checkbox).toBeChecked({ checked: !inherited });
  }
  await expect(save).toBeEnabled();

  let reopened = false;
  try {
    await save.click();
    await expect(saved).toBeVisible();

    await waitForApiQuota();
    await openAuthenticatedPage(page, formUrl);
    await openDrawer();
    reopened = true;
    await expect(inherit).toBeEnabled();
    await expect(inherit).not.toBeChecked();
    for (const { checkbox, inherited } of options) {
      await expect(checkbox).toBeEnabled();
      await expect(checkbox).toBeChecked({ checked: !inherited });
    }
    await expect(save).toBeDisabled();
  } finally {
    if (!reopened) {
      await waitForApiQuota();
      await openAuthenticatedPage(page, formUrl);
      await openDrawer();
    }
    await expect(inherit).toBeEnabled();
    if (!(await inherit.isChecked())) {
      await inheritLabel.click();
      await save.click();
      await expect(saved).toBeVisible();
    }
    await expect(inherit).toBeChecked();
    for (const { checkbox, inherited } of options) {
      await expect(checkbox).toBeDisabled();
      await expect(checkbox).toBeChecked({ checked: inherited });
    }
    await expect(save).toBeDisabled();
  }
});

test('User can edit and cancel review settings for a public form', async ({ page }) => {
  await mockInheritedFormSetting(page, 'audience', { mode: 'public', idps: [] });
  await mockInheritedFormSetting(page, 'review', {
    allowStatusUpdates: false,
    allowSubmitterRevision: false,
  });
  const drawer = await openSettingsDrawer(
    page,
    'review-settings',
    settingsLabels.reviewSettingsDrawerLabel,
  );
  const inherit = drawer.getByRole('checkbox', {
    name: settingsLabels.inheritWorkspaceLabel,
    exact: true,
  });
  const statusUpdates = drawer.getByRole('checkbox', {
    name: settingsLabels.allowStatusUpdatesLabel,
    exact: true,
  });
  const revision = drawer.getByRole('checkbox', {
    name: settingsLabels.allowSubmitterRevisionLabel,
    exact: true,
  });
  const save = drawer.getByTestId('form-settings-review-settings-save');
  await expect(
    drawer.getByText(settingsLabels.allowSubmitterRevisionPublicNote, { exact: true }),
  ).toBeVisible();
  await expect(inherit).toBeEnabled();
  await expect(inherit).toBeChecked();
  await expect(statusUpdates).toBeDisabled();
  await expect(revision).toBeDisabled();
  const inheritedRevision = await revision.isChecked();

  await drawer.getByText(settingsLabels.inheritWorkspaceLabel, { exact: true }).click();
  await expect(inherit).not.toBeChecked();
  await expect(statusUpdates).toBeEnabled();
  await expect(revision).toBeEnabled();
  await drawer.getByText(settingsLabels.allowSubmitterRevisionLabel, { exact: true }).click();
  await expect(revision).toBeChecked({ checked: !inheritedRevision });
  await expect(save).toBeEnabled();

  await drawer.getByTestId('form-settings-review-settings-cancel').click();
  await expect(inherit).toBeChecked();
  await expect(statusUpdates).toBeDisabled();
  await expect(revision).toBeDisabled();
  await expect(revision).toBeChecked({ checked: inheritedRevision });
  await expect(save).toBeDisabled();
});

async function openVersionHistory(page: Page) {
  const versionTab = page.getByTestId('version-tab');
  await expect(versionTab).toBeEnabled();
  await versionTab.click();
  await expect(versionTab).toHaveAttribute('aria-selected', 'true');

  const panel = page.getByRole('tabpanel', { name: dictionaries.form.historyTab, exact: true });
  const table = panel.getByRole('table', { name: dictionaries.form.historyTab, exact: true });
  await expect(table).toBeVisible();
  return table;
}

test('User can validate version history and open the published version', async ({ page }) => {
  const table = await openVersionHistory(page);
  for (const name of [
    dictionaries.general.version,
    dictionaries.form.status,
    dictionaries.submission.formList.columns.createdBy,
    dictionaries.submission.formList.columns.createdAt,
    dictionaries.submission.formList.columns.quickLinks,
  ]) {
    await expect(table.getByRole('columnheader').getByText(name, { exact: true })).toBeVisible();
  }

  const publishedRow = table
    .getByRole('row')
    .filter({ has: page.getByRole('cell', { name: '1', exact: true }) })
    .filter({ has: page.getByText('Published', { exact: true }) });
  await expect(publishedRow).toHaveCount(1);
  await expect(publishedRow.getByRole('cell', { name: '1', exact: true })).toBeVisible();
  await expect(publishedRow.locator('[data-testid$="-created-date"]')).not.toBeEmpty();
  await expect(
    publishedRow.getByText(dictionaries.form.newVersionFrom, { exact: true }),
  ).toBeVisible();

  const versionSort = table.getByTestId('datatable-sort-versionNo');
  await expect(versionSort.locator('..')).toHaveAttribute('aria-sort', 'descending');
  await versionSort.click();
  await expect(versionSort.locator('..')).toHaveAttribute('aria-sort', 'ascending');
  await expect(page).toHaveURL(
    (url) => url.searchParams.get('formVersions.sort') === 'versionNo:asc',
  );
  await expect(publishedRow).toBeVisible();

  await publishedRow.getByText(dictionaries.header.design, { exact: true }).click();
  await expect(page.getByTestId('designer-tab')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('page-notice-published-version')).toBeVisible();
});

test('User can save a new version with an additional component and keep the published version unchanged', async ({
  page,
}) => {
  const table = await openVersionHistory(page);
  const versionRow = (name: string) =>
    table.getByRole('row').filter({
      has: page.getByRole('cell', { name, exact: true }),
    });
  const published = versionRow('1');
  const draft = versionRow('2');
  const label = 'Delivery instructions';
  await expect(published.getByTestId(/-status-tag$/)).toHaveText('Published');
  await expect(published.getByTestId(/-deleteVersion-link$/)).toHaveCount(0);
  await expect(draft).toHaveCount(0);
  await published.getByTestId(/-newVersionFrom-link$/).click();
  await expect(page.getByTestId('designer-tab')).toHaveAttribute('aria-selected', 'true');
  await expect(
    page.getByText(dictionaries.form.versionOpened.replace('{version}', '2')),
  ).toBeVisible();

  const canvas = page.locator('.builder-components.drag-container');
  await expect(canvas.locator('input[name="data[textField]"]')).toBeVisible();
  await dragComponentToCanvas(
    page.locator('span[data-group="basic"][data-type="textfield"]'),
    canvas,
  );
  await page.locator('input[name="data[label]"]').fill(label);
  await page.locator('button[ref="saveButton"]').click();
  await expect(canvas.getByText(label, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Form saved successfully.', { exact: true })).toBeVisible();

  try {
    await page.reload();
    await openVersionHistory(page);
    await expect(table.getByTestId(/-status-tag$/)).toHaveText(['Draft', 'Published']);
    await expect(draft.getByTestId(/-created-date$/)).not.toBeEmpty();
    for (const row of [published, draft]) {
      await row.getByTestId(/-design-link$/).click();
      await expect(page.getByTestId('designer-tab')).toHaveAttribute('aria-selected', 'true');
      await page.getByRole('button', { name: 'Preview', exact: true }).click();
      const preview = page.getByRole('dialog', { name: /Form Preview/ });
      await expect(preview.locator('input[name="data[textField]"]')).toBeVisible();
      await expect(preview.getByText(label, { exact: true })).toHaveCount(row === draft ? 1 : 0);
      await page.getByRole('button', { name: 'Close Preview', exact: true }).click();
      await openVersionHistory(page);
    }
  } finally {
    if (!(await table.isVisible())) {
      await page.reload();
      await openVersionHistory(page);
    }
    await draft.getByTestId(/-deleteVersion-link$/).click();
    await page.getByTestId('confirm-modal-confirm').click();
    await expect(draft).toHaveCount(0);
    await expect(published.getByTestId(/-status-tag$/)).toHaveText('Published');
  }
});

test('User can validate the submissions tab for the created form', async ({ page }) => {
  const submissionsTab = page.getByTestId('submission-tab');
  await expect(submissionsTab).toBeEnabled();
  await submissionsTab.click();
  await expect(submissionsTab).toHaveAttribute('aria-selected', 'true');

  const panel = page.getByRole('tabpanel', { name: dictionaries.form.submissionTab, exact: true });
  const table = panel.getByRole('table', {
    name: dictionaries.submission.submissions,
    exact: true,
  });
  await expect(table).toBeVisible();
  for (const name of [
    dictionaries.submission.confirmationId,
    dictionaries.general.version,
    dictionaries.submission.submitter,
    dictionaries.form.status,
    dictionaries.submission.submittedAt,
    dictionaries.submission.actions,
  ]) {
    await expect(table.getByRole('columnheader').getByText(name, { exact: true })).toBeVisible();
  }
  await expect(table.getByText(dictionaries.submission.emptyList, { exact: true })).toBeVisible();
  await expect(table.getByRole('row')).toHaveCount(2);

  const dateSort = table.getByTestId('datatable-sort-submittedAt');
  await expect(dateSort.locator('..')).toHaveAttribute('aria-sort', 'descending');
  await dateSort.click();
  await expect(dateSort.locator('..')).toHaveAttribute('aria-sort', 'ascending');
  await expect(page).toHaveURL(
    (url) => url.searchParams.get('formSubmissions.sort') === 'submittedAt:asc',
  );
  await expect(table.getByText(dictionaries.submission.emptyList, { exact: true })).toBeVisible();
});

test('User can validate the share tab and copy the form link', async ({
  page,
  context,
  title,
  formUrl,
  formSetup,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], {
    origin: new URL(page.url()).origin,
  });
  const shareTab = page.getByTestId('share-tab');
  await expect(shareTab).toBeEnabled();
  await shareTab.click();
  await expect(shareTab).toHaveAttribute('aria-selected', 'true');

  const panel = page.getByRole('tabpanel', { name: dictionaries.form.shareTab, exact: true });
  await expect(panel.getByTestId('share-tab-formName')).toHaveText(title);
  await expect(panel.getByTestId('share-tab-ministryOrOrg')).toContainText(
    dictionaries.form.ministryOrOrg,
  );
  const formId = new URL(formUrl).pathname.split('/').pop();
  const formLink = panel.getByTestId('share-tab-form-link');
  await expect(formLink).toBeVisible();
  await expect(formLink).toContainText(`/en/form/${formId}`);
  const shareUrl = (await formLink.innerText()).trim();
  expect(new URL(shareUrl).protocol).toBe('https:');

  const copyButton = panel.getByTestId('share-tab-copyToClip');
  await expect(copyButton).toBeEnabled();
  await copyButton.click();
  await expect(page.getByText(dictionaries.form.copiedNotification, { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(shareUrl);
  await writeFile(
    formSetupFile,
    JSON.stringify({ ...formSetup, submissionUrl: shareUrl }, null, 2),
  );
});
