import { test, expect } from '../fixtures/form_setup';
import dictionaries from '../../../frontend/dictionaries/en.json';
import { openAuthenticatedPage } from '../support/open_authenticated_page';

test.describe.configure({ timeout: 60_000 });

test.beforeEach(async ({ page, baseURL, title, workspaceName }) => {
  if (!baseURL) throw new Error('Playwright baseURL must be configured');
  await openAuthenticatedPage(page, `${baseURL.replace(/\/$/, '')}/forms`);
  await expect(page).toHaveURL(/\/forms(?:\?|$)/);
  await expect(page.getByRole('table', { name: 'Forms', exact: true })).toBeVisible();

  const search = page.getByTestId('search-forms-text').getByRole('textbox', { name: 'Search' });
  await search.fill(title);
  await page.getByText(title, { exact: true }).click();
  await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
  await expect(page.getByText(`Workspace: ${workspaceName}`, { exact: true })).toBeVisible();

  const permissionsTab = page.getByTestId('permissions-tab');
  await expect(permissionsTab).toBeEnabled();
  await permissionsTab.click();
  await expect(permissionsTab).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('form-permissions-tab')).toBeVisible();
});

test('User can search form permissions by inherited workspace group', async ({ page }) => {
  const tab = page.getByTestId('form-permissions-tab');
  await expect(tab.getByTestId('form-permissions-scope')).toBeVisible();
  await expect(tab.getByTestId('form-permissions-search-help')).toBeVisible();

  const legend = tab.getByTestId('form-permissions-legend');
  await expect(legend).toBeVisible();
  for (const source of ['workspace', 'added', 'removed']) {
    await expect(legend.locator(`[data-source="${source}"]`)).toBeVisible();
  }

  // Search by group name and confirm the form administrator row matches.
  const searchInput = tab
    .getByTestId('search-form-permissions-text')
    .getByRole('textbox', { name: 'Search' });
  const search = tab.getByTestId('search-form-permissions-button');
  await searchInput.fill('E2E nonexistent group 92f786');
  await search.click();
  await expect(tab.getByTestId('datatable-empty')).toHaveText(
    dictionaries.formPermissions.noMatches,
  );
  await searchInput.fill('Form administrators');
  await search.click();

  const adminChip = tab.locator('[data-testid^="form-member-group-"][data-source="workspace"]', {
    hasText: 'Form administrators',
  });
  await expect(adminChip.first()).toBeVisible();
  await expect(tab.getByTestId('datatable-empty')).toBeHidden();
});

test('User can preview and cancel removal of an inherited form group', async ({ page }) => {
  const tab = page.getByTestId('form-permissions-tab');
  const admin = page.locator('[data-testid^="form-member-group-"][data-source="workspace"]', {
    hasText: 'Form administrators',
  });
  const row = tab.getByRole('row').filter({ has: admin }).first();
  const edit = row.getByTestId(/^edit-form-member-button-/);
  await edit.click();

  const form = tab.getByTestId('form-member-edit-form');
  const groups = form.getByRole('group', { name: 'Groups on this form', exact: true });
  const checkbox = groups.getByRole('checkbox', { name: 'Form administrators', exact: true });
  const preview = form.getByTestId('form-member-preview');
  const inherited = preview.locator('[data-source="workspace"]', {
    hasText: 'Form administrators',
  });
  await expect(checkbox).toBeChecked();
  await expect(inherited).toBeVisible();
  await groups.getByText('Form administrators', { exact: true }).click();
  await expect(checkbox).not.toBeChecked();
  await expect(inherited).toBeHidden();
  await expect(
    preview.locator('[data-source="removed"]', { hasText: 'Form administrators' }),
  ).toBeVisible();
  await form.getByTestId('form-member-cancel-button').click();
  await expect(form).toBeHidden();

  await edit.click();
  await expect(checkbox).toBeChecked();
  await expect(inherited).toBeVisible();
  await form.getByTestId('form-member-cancel-button').click();
});

test('User can add and remove the Form submitters group on a form', async ({ page }) => {
  const tab = page.getByTestId('form-permissions-tab');
  const row = tab
    .getByRole('row')
    .filter({
      has: page.locator('[data-source="workspace"]', { hasText: 'Form administrators' }),
    })
    .first();
  const editButton = row.getByTestId(/^edit-form-member-button-/);
  await editButton.click();

  const editForm = tab.getByTestId('form-member-edit-form');
  await expect(editForm).toBeVisible();
  const groupChoices = editForm.getByRole('group', { name: 'Groups on this form', exact: true });
  const submittersCheckbox = groupChoices.getByRole('checkbox', {
    name: 'Form submitters',
    exact: true,
  });
  const submittersLabel = groupChoices.getByText('Form submitters', { exact: true });
  test.skip(
    await submittersCheckbox.isChecked(),
    'Administrator already belongs to Form submitters',
  );
  const addedChip = row.locator('[data-source="added"]', { hasText: 'Form submitters' });
  const preview = editForm.getByTestId('form-member-preview');
  const submittersPreview = preview.locator('[data-source]', { hasText: 'Form submitters' });
  await expect(addedChip).toHaveCount(0);
  let addedOverride = false;
  try {
    await submittersLabel.click();
    await expect(submittersCheckbox).toBeChecked();
    await expect(submittersPreview).toHaveAttribute('data-source', 'added');
    await editForm.getByTestId('form-member-submit-button').click();
    await expect(editForm).not.toBeVisible();
    addedOverride = true;

    await expect(addedChip).toBeVisible();
  } finally {
    if (addedOverride) {
      await editButton.click();
      await expect(editForm).toBeVisible();
      await expect(submittersCheckbox).toBeChecked();
      await submittersLabel.click();
      await expect(submittersCheckbox).not.toBeChecked();
      await expect(submittersPreview).toHaveCount(0);
      await editForm.getByTestId('form-member-submit-button').click();
      await expect(editForm).not.toBeVisible();
    }
  }
  await expect(addedChip).toHaveCount(0);
  await editButton.click();
  await expect(submittersCheckbox).toBeVisible();
  await expect(submittersCheckbox).not.toBeChecked();
  await expect(submittersPreview).toHaveCount(0);
  await editForm.getByTestId('form-member-cancel-button').click();
});

test('User cannot add a person to a form without selecting a person and group', async ({
  page,
}) => {
  const tab = page.getByTestId('form-permissions-tab');
  await expect(tab.getByTestId(/^edit-form-member-button-/).first()).toBeVisible();
  const addButton = tab.getByTestId('add-form-member-button');
  test.skip(!(await addButton.isVisible()), 'User search is disabled');
  await addButton.click();
  const addForm = tab.getByTestId('form-member-add-form');
  await expect(addForm).toBeVisible();
  const submit = addForm.getByTestId('form-member-submit-button');
  await expect(submit).toBeDisabled();
  await addForm.getByText('Form submitters', { exact: true }).click();
  await expect(
    addForm.getByRole('checkbox', { name: 'Form submitters', exact: true }),
  ).toBeChecked();
  await expect(submit).toBeDisabled();
  await expect(addForm.getByTestId('form-member-outside-workspace')).toContainText(
    dictionaries.formPermissions.outsideWorkspace,
  );
  await addForm.getByTestId('form-member-cancel-button').click();
  await expect(addForm).not.toBeVisible();
});
