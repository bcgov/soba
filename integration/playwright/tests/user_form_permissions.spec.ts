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
});

test('User can view, search, and override form-level group permissions', async ({ page }) => {
  const permissionsTab = page.getByTestId('permissions-tab');
  await expect(permissionsTab).toBeEnabled();
  await permissionsTab.click();
  await expect(permissionsTab).toHaveAttribute('aria-selected', 'true');

  const tab = page.getByTestId('form-permissions-tab');
  await expect(tab).toBeVisible();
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
  await searchInput.fill('Form administrators');
  await tab.getByTestId('search-form-permissions-button').click();

  const adminChip = tab.locator('[data-testid^="form-member-group-"][data-source="workspace"]', {
    hasText: 'Form administrators',
  });
  await expect(adminChip.first()).toBeVisible();

  // Open the editor and add a form-only group override (Form submitters), then revert it.
  const editButton = tab.locator('[data-testid^="edit-form-member-button-"]').first();
  await editButton.click();

  const editForm = tab.getByTestId('form-member-edit-form');
  await expect(editForm).toBeVisible();
  const groupChoices = editForm.getByRole('group', { name: 'Groups on this form', exact: true });
  const submittersCheckbox = groupChoices.getByRole('checkbox', {
    name: 'Form submitters',
    exact: true,
  });
  const submittersLabel = groupChoices.getByText('Form submitters', { exact: true });
  const wasSubmitter = await submittersCheckbox.isChecked();
  if (!wasSubmitter) {
    let addedOverride = false;
    try {
      await submittersLabel.click();
      await expect(submittersCheckbox).toBeChecked();
      await expect(
        editForm
          .getByTestId('form-member-preview')
          .locator('[data-source="added"]', { hasText: 'Form submitters' }),
      ).toBeVisible();
      await editForm.getByTestId('form-member-submit-button').click();
      await expect(editForm).not.toBeVisible();
      addedOverride = true;

      const addedChip = tab.locator('[data-testid^="form-member-group-"][data-source="added"]', {
        hasText: 'Form submitters',
      });
      await expect(addedChip.first()).toBeVisible();
    } finally {
      if (addedOverride) {
        await tab.locator('[data-testid^="edit-form-member-button-"]').first().click();
        await expect(editForm).toBeVisible();
        await submittersLabel.click();
        await expect(submittersCheckbox).not.toBeChecked();
        await editForm.getByTestId('form-member-submit-button').click();
        await expect(editForm).not.toBeVisible();
      }
    }
    const addedChip = tab.locator('[data-testid^="form-member-group-"][data-source="added"]', {
      hasText: 'Form submitters',
    });
    await expect(addedChip).toHaveCount(0);
  } else {
    await editForm.getByTestId('form-member-cancel-button').click();
    await expect(editForm).not.toBeVisible();
  }

  // Verify the add-person form opens when user search is enabled.
  const addButton = tab.getByTestId('add-form-member-button');
  if (await addButton.isVisible()) {
    await addButton.click();
    const addForm = tab.getByTestId('form-member-add-form');
    await expect(addForm).toBeVisible();
    await expect(addForm.getByTestId('form-member-outside-workspace')).toContainText(
      dictionaries.formPermissions.outsideWorkspace,
    );
    await addForm.getByTestId('form-member-cancel-button').click();
    await expect(addForm).not.toBeVisible();
  }
});
