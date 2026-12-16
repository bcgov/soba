import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/form_setup';
import dictionaries from '../../../frontend/dictionaries/en.json';
import { openAuthenticatedPage } from '../support/open_authenticated_page';

const settingsLabels = dictionaries.form.settings;
const accessLabels = dictionaries.workspaces.access;
const membersLabels = dictionaries.workspaces.members;

// The person the access tests add and take out again. The member lists are searched by their full
// email, which matches no one else; the directory search finds them by the start of it.
const MEMBER_SEARCH = 'nimya';
const MEMBER_EMAIL = 'nimya.1.john@gov.bc.ca';

async function openWorkspaceFormSettings(page: Page) {
  const tab = page.getByTestId('workspace-form-settings-tab');
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('workspace-form-settings-intro')).toHaveText(
    dictionaries.workspaces.formSettingsIntro,
  );
}

/** Workspace Permissions searched for the test person, once it shows their row or no one. */
async function searchWorkspaceMembers(page: Page) {
  const tab = page.getByTestId('workspace-members-tab');
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  const content = page.getByTestId('workspace-members');
  await content.getByRole('textbox', { name: /search/i }).fill(MEMBER_EMAIL);
  await content.getByTestId('search-ws-members-button').click();
  await expect(page).toHaveURL(
    (url) => url.searchParams.get('workspaceMembers.q') === MEMBER_EMAIL,
  );
  const row = content.getByRole('row').filter({
    has: page.getByRole('cell', { name: MEMBER_EMAIL, exact: true }),
  });
  const empty = content.getByTestId('datatable-empty');
  await expect(row.or(empty)).toBeVisible();
  return row;
}

/** Takes the test person out of the workspace, if they are in it. */
async function removeTestMember(page: Page) {
  const row = await searchWorkspaceMembers(page);
  if ((await row.count()) === 0) return;
  await row.getByTestId(/^ws-member-remove-button-/).click();
  await page.getByTestId('confirm-modal-confirm').click();
  await expect(row).toHaveCount(0);
}

test.describe.configure({ timeout: 60_000 });

test.beforeEach(async ({ page, baseURL, workspaceName }) => {
  if (!baseURL) throw new Error('Playwright baseURL must be configured');
  await openAuthenticatedPage(page, `${baseURL.replace(/\/$/, '')}/workspaces`);
  await expect(page).toHaveURL(/\/workspaces(?:\?|$)/);
  const search = page.getByTestId('search-workspaces-text').getByRole('textbox');
  await expect(search).toBeEditable({ timeout: 15000 });
  await search.fill(workspaceName);
  await page.getByTestId('search-workspaces-button').click();

  await expect(page).toHaveURL((url) => url.searchParams.get('workspaces.q') === workspaceName);

  const workspaceRow = page
    .getByRole('table')
    .getByRole('row')
    .filter({
      has: page.getByRole('button', { name: workspaceName, exact: true }),
    });
  await expect(workspaceRow).toBeVisible();
  await workspaceRow.getByRole('button', { name: 'Manage', exact: true }).click();
  await expect(page).toHaveURL(/\/workspace\/[^/?#]+$/);
  await expect(page.getByTestId('workspace-name').getByRole('textbox')).toHaveValue(workspaceName);
});

test('User can edit and save workspace settings', async ({ page, workspaceName }) => {
  const settingsTab = page.getByRole('tab', {
    name: dictionaries.workspaces.settingsTab,
    exact: true,
  });
  await expect(settingsTab).toHaveAttribute('aria-selected', 'true');

  const name = page.getByTestId('workspace-name').getByRole('textbox');
  const saveButton = page.getByTestId('workspace-save');
  await name.fill('');
  await expect(saveButton).toBeDisabled();
  await name.fill(workspaceName);

  const organization = page.getByTestId('workspace-your-org');
  await organization.click();
  await page.getByRole('option', { name: 'BC Public Service Agency (PSA)', exact: true }).click();
  await expect(organization).toContainText('BC Public Service Agency (PSA)');
  await page.getByTestId('workspace-use-case').click();

  const collectionUseCase = dictionaries.useCases['registration'];
  if (collectionUseCase) {
    await page
      .getByRole('option', {
        name: new RegExp(collectionUseCase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
      })
      .click();
  }
  const disclaimerCheckbox = page.getByRole('checkbox', {
    name: /I agree to the disclaimer and statement of responsibility/i,
  });
  const disclaimerLabel = page.getByText(
    /I agree to the disclaimer and statement of responsibility/i,
  );
  await disclaimerLabel.scrollIntoViewIfNeeded();
  await expect(disclaimerLabel).toBeVisible();
  await expect(disclaimerLabel).toBeEnabled();
  if (!(await disclaimerCheckbox.isChecked())) {
    await disclaimerLabel.click();
  }
  await expect(disclaimerCheckbox).toBeChecked();
  await expect(saveButton).toBeEnabled({ timeout: 15000 });
  await saveButton.click();
  await expect(page).toHaveURL(/\/workspaces(?:\?|$)/);
});

test('User can cancel an unsaved workspace name change', async ({ page, workspaceName }) => {
  const workspaceUrl = page.url();
  const name = page.getByTestId('workspace-name').getByRole('textbox');
  const editedName = `${workspaceName} ${randomUUID().slice(0, 8)}`;
  await name.fill(editedName);
  await expect(name).toHaveValue(editedName);
  await page.getByTestId('workspace-cancel').click();
  await expect(page).toHaveURL(/\/workspaces(?:\?|$)/);

  await openAuthenticatedPage(page, workspaceUrl);
  await expect(name).toHaveValue(workspaceName);
});

test('User can validate and save the workspace form audience', async ({ page }) => {
  await openWorkspaceFormSettings(page);

  const audienceDrawer = page.getByTestId('accordion-workspace-audience');
  const audienceToggle = audienceDrawer.getByRole('button', { name: 'Form Audience', exact: true });
  await expect(audienceToggle).toBeVisible();
  if ((await audienceToggle.getAttribute('aria-expanded')) !== 'true') {
    await audienceToggle.click();
  }
  await expect(audienceToggle).toHaveAttribute('aria-expanded', 'true');

  const audiencePanel = audienceDrawer.getByRole('group').filter({
    has: page.getByRole('radiogroup', { name: 'Who can submit', exact: true }),
  });
  await expect(audiencePanel).toBeVisible();
  await expect(audiencePanel).toHaveAttribute('aria-hidden', 'false');

  const audienceModes = audiencePanel.getByRole('radiogroup', {
    name: 'Who can submit',
    exact: true,
  });
  await expect(audienceModes).toBeVisible();
  await expect(audienceModes).toHaveAttribute('aria-orientation', 'vertical');
  await expect(audienceModes.getByRole('radio')).toHaveCount(3);
  for (const name of ['Public', 'Protected', 'Members only']) {
    const radio = audienceModes.getByRole('radio', { name, exact: true });
    await expect(audienceModes.getByText(name, { exact: true })).toBeVisible();
    await expect(radio).toBeEnabled();
    await expect(radio).toBeChecked({ checked: name === 'Protected' });
  }

  const allowedLogins = audiencePanel.getByRole('group', { name: 'Allowed logins', exact: true });
  await expect(allowedLogins).toBeVisible();
  await expect(allowedLogins.getByRole('checkbox')).toHaveCount(2);
  for (const name of ['BCeID Business', 'IDIR - MFA']) {
    const checkbox = allowedLogins.getByRole('checkbox', { name, exact: true });
    await expect(allowedLogins.getByText(name, { exact: true })).toBeVisible();
    await expect(checkbox).toBeEnabled();
  }

  const audienceSave = audiencePanel.getByRole('button', { name: 'Save', exact: true });
  await expect(audienceSave).toBeVisible();
  await expect(audienceSave).toHaveAttribute('type', 'submit');
  await expect(audienceSave).toBeDisabled();
  const audienceCancel = audiencePanel.getByRole('button', { name: 'Cancel', exact: true });
  await expect(audienceCancel).toBeVisible();
  await expect(audienceCancel).toHaveAttribute('type', 'button');
  await expect(audienceCancel).toBeEnabled();

  const idirMfaCheckbox = allowedLogins.getByRole('checkbox', { name: 'IDIR - MFA', exact: true });
  const bceidBusinessCheckbox = allowedLogins.getByRole('checkbox', {
    name: 'BCeID Business',
    exact: true,
  });
  const bceidWasSelected = await bceidBusinessCheckbox.isChecked();
  const bceidLabel = allowedLogins.getByText('BCeID Business', { exact: true });
  await bceidLabel.click();
  await expect(bceidBusinessCheckbox).toBeChecked({ checked: !bceidWasSelected });
  await audienceCancel.click();
  await expect(bceidBusinessCheckbox).toBeChecked({ checked: bceidWasSelected });
  await expect(audienceSave).toBeDisabled();

  // A previous run may have saved BCeID. Start this validation with only IDIR selected.
  if (!(await idirMfaCheckbox.isChecked())) {
    await allowedLogins.getByText('IDIR - MFA', { exact: true }).click();
  }
  if (await bceidBusinessCheckbox.isChecked()) {
    await allowedLogins.getByText('BCeID Business', { exact: true }).click();
  }
  await expect(idirMfaCheckbox).toBeChecked();
  await expect(bceidBusinessCheckbox).not.toBeChecked();
  await allowedLogins.getByText('IDIR - MFA', { exact: true }).click();
  await expect(idirMfaCheckbox).not.toBeChecked();
  await expect(
    allowedLogins.getByText('Select at least one login.', { exact: true }),
  ).toBeVisible();
  await expect(audienceSave).toBeDisabled();

  await allowedLogins.getByText('BCeID Business', { exact: true }).click();
  await expect(bceidBusinessCheckbox).toBeChecked();
  await expect(
    allowedLogins.getByText('Select at least one login.', { exact: true }),
  ).not.toBeVisible();
  await expect(audienceSave).toBeEnabled();
  await audienceSave.click();
  await expect(
    page.getByText(dictionaries.form.settings.formSettingsDrawerSaveSuccessMessage, {
      exact: true,
    }),
  ).toBeVisible();
  await expect(audienceSave).toBeDisabled();
});

for (const { id, settingsKey, label, options } of [
  {
    id: 'workspace-submitter',
    settingsKey: 'submitter',
    label: settingsLabels.submitterSettingsDrawerLabel,
    options: [settingsLabels.allowSubmitterDraftsLabel],
  },
  {
    id: 'workspace-review',
    settingsKey: 'review',
    label: settingsLabels.reviewSettingsDrawerLabel,
    options: [settingsLabels.allowStatusUpdatesLabel, settingsLabels.allowSubmitterRevisionLabel],
  },
]) {
  test(`User can cancel and save workspace ${label.toLowerCase()}`, async ({ page }) => {
    const drawer = page.getByTestId(`accordion-${id}`);
    const toggle = drawer.getByRole('button', { name: label, exact: true });
    const save = drawer.getByTestId(`form-settings-${id}-save`);
    const cancel = drawer.getByTestId(`form-settings-${id}-cancel`);
    const saved = page.getByText(settingsLabels.formSettingsDrawerSaveSuccessMessage, {
      exact: true,
    });
    const controls = options.map((name) => ({
      checkbox: drawer.getByRole('checkbox', { name, exact: true }),
      label: drawer.getByText(name, { exact: true }),
    }));
    const workspaceId = new URL(page.url()).pathname.split('/').pop();
    const settingsPath = `/workspaces/${workspaceId}/settings/${settingsKey}`;
    const openDrawer = async (reload = false) => {
      // A reload can start the GET before we click the tab if it was already selected.
      const [response] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res.request().method() === 'GET' && new URL(res.url()).pathname.endsWith(settingsPath),
          { timeout: 20_000 },
        ),
        (async () => {
          if (reload) await page.reload();
          await openWorkspaceFormSettings(page);
        })(),
      ]);
      expect(response.ok(), `GET ${settingsPath} returned HTTP ${response.status()}`).toBe(true);

      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      for (const { checkbox } of controls) await expect(checkbox).toBeEnabled();
    };

    await openDrawer();
    await expect(save).toBeDisabled();
    await expect(cancel).toBeEnabled();

    const original = await Promise.all(
      controls.map(async (control) => ({
        ...control,
        checked: await control.checkbox.isChecked(),
      })),
    );
    const changeOptions = async () => {
      for (const { checkbox, label, checked } of original) {
        await label.click();
        await expect(checkbox).toBeChecked({ checked: !checked });
      }
      await expect(save).toBeEnabled();
    };

    await changeOptions();
    await cancel.click();
    for (const { checkbox, checked } of original) await expect(checkbox).toBeChecked({ checked });
    await expect(save).toBeDisabled();

    await changeOptions();
    let reopened = false;
    try {
      await save.click();
      await expect(saved).toBeVisible();
      await expect(save).toBeDisabled();
      await openDrawer(true);
      reopened = true;
      for (const { checkbox, checked } of original) {
        await expect(checkbox).toBeChecked({ checked: !checked });
      }
    } finally {
      if (!reopened) await openDrawer(true);
      for (const { checkbox, label, checked } of original) {
        if ((await checkbox.isChecked()) !== checked) await label.click();
      }
      if (await save.isEnabled()) {
        await save.click();
        await expect(saved).toBeVisible();
        await expect(save).toBeDisabled();
      }
    }
  });
}

test('User sees the draft note for a public workspace audience', async ({ page }) => {
  await page.route('**/workspaces/*/settings/audience', async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }
    await route.fulfill({ json: { values: { mode: 'public', idps: [] }, version: 1 } });
  });
  await openWorkspaceFormSettings(page);
  const drawer = page.getByTestId('accordion-workspace-submitter');
  await drawer.getByRole('button', { name: settingsLabels.submitterSettingsDrawerLabel }).click();
  const publicNote = drawer.getByTestId('workspace-settings-allow-drafts-public-note');
  await expect(
    publicNote.getByText(settingsLabels.allowSubmitterDraftsPublicNote, { exact: true }),
  ).toBeVisible();
  await expect(
    drawer.getByRole('checkbox', { name: settingsLabels.allowSubmitterDraftsLabel, exact: true }),
  ).toBeEnabled();
});

test('User can manage post submission settings for a workspace', async ({ page }) => {
  await page.getByTestId('workspace-post-submission-tab').click();
  const emailDrawer = page.getByTestId('accordion-post-submission-email-addresses');
  const emailToggle = emailDrawer.getByRole('button', { expanded: false });
  if (await emailToggle.count()) await emailToggle.click();
  const emailCheckbox = page.getByTestId('post-submission-email-enabled');
  await expect(emailCheckbox).toBeVisible();
  if (await emailCheckbox.locator('input[type="checkbox"]').isChecked()) {
    await emailCheckbox.click();
  }
  const emailChips = page.getByTestId('post-submission-email-list').getByRole('row');
  while ((await emailChips.count()) > 0) {
    await emailChips.first().getByRole('button').click();
  }
  await expect(emailCheckbox.locator('input[type="checkbox"]')).not.toBeChecked();
  await emailCheckbox.click();
  await expect(emailCheckbox.locator('input[type="checkbox"]')).toBeChecked();
  await expect(page.getByText('No addresses yet.')).toBeVisible();
  await expect(page.locator('[slot="errorMessage"]')).toContainText(
    'Add at least one address, or turn these emails off.',
  );
  await page.locator('input[inputmode="email"]').fill('test');
  await page.locator('input[inputmode="email"]').press('Enter');
  await expect(
    page
      .getByTestId('post-submission-email-input')
      .getByText('Not a valid email address. Fix or remove the text in the field.'),
  ).toBeVisible();
  await page.locator('input[inputmode="email"]').fill('test@example.com');
  await expect(
    page.getByTestId('form-settings-post-submission-email-addresses-save'),
  ).toBeVisible();
  await expect(
    page.getByTestId('form-settings-post-submission-email-addresses-cancel'),
  ).toBeVisible();
  await page.getByTestId('form-settings-post-submission-email-addresses-save').click();
  await expect(page.getByText('Changes updated successfully.')).toBeVisible();
});
test('User can validate job status, type and form dropdowns for a workspace', async ({ page }) => {
  const jobsTab = page.getByTestId('workspace-jobs-tab');
  await jobsTab.click();
  await expect(jobsTab).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText(dictionaries.jobs.workspaceIntro, { exact: true })).toBeVisible();

  const statusDropdown = page.getByTestId('jobs-status-filter').getByRole('button');
  await statusDropdown.click();
  await expect(statusDropdown).toHaveAttribute('aria-expanded', 'true');

  const listbox = page.getByRole('listbox');
  const expectedStatuses = [
    'All statuses',
    'Queued',
    'Running',
    'Succeeded',
    'Failed',
    'Cancelled',
  ];
  await expect(listbox.getByRole('option')).toHaveText(expectedStatuses);
  for (const status of expectedStatuses) {
    await expect(listbox.getByRole('option', { name: status, exact: true })).toBeVisible();
  }

  await listbox.press('Escape');
  await expect(statusDropdown).toHaveAttribute('aria-expanded', 'false');

  const typeDropdown = page.getByTestId('jobs-type-filter').getByRole('button');
  await typeDropdown.click();
  await expect(typeDropdown).toHaveAttribute('aria-expanded', 'true');
  await expect(listbox).toBeVisible();

  const emailPackage = dictionaries.postSubmission.emailPackage;
  const expectedTypes = [
    dictionaries.jobs.allTypes,
    dictionaries.jobs.types.submissionSubmitted,
    dictionaries.postSubmission.email.label,
    emailPackage.label,
    // An action's later step is listed after the action, named "<action>: <step>".
    dictionaries.jobs.types.actionStep
      .replace('{action}', emailPackage.label)
      .replace('{step}', emailPackage.emailStep),
    dictionaries.postSubmission.log.label,
    dictionaries.jobs.types.submissionStatusChanged,
    dictionaries.jobs.types.submissionStatusEmail,
    dictionaries.jobs.types.submissionEmailCopy,
  ];
  await expect(listbox.getByRole('option')).toHaveText(expectedTypes);
  for (const type of expectedTypes) {
    await expect(listbox.getByRole('option', { name: type, exact: true })).toBeVisible();
  }

  await listbox.press('Escape');
  await expect(typeDropdown).toHaveAttribute('aria-expanded', 'false');

  const formsDropdown = page.getByTestId('jobs-form-filter').getByRole('button');
  await formsDropdown.click();
  await expect(formsDropdown).toHaveAttribute('aria-expanded', 'true');

  const allFormsOption = listbox.getByRole('option', {
    name: dictionaries.jobs.allForms,
    exact: true,
  });
  await expect(allFormsOption).toBeVisible();
  await allFormsOption.click();
  await expect(formsDropdown).toContainText(dictionaries.jobs.allForms);
  await expect(formsDropdown).toHaveAttribute('aria-expanded', 'false');

  const resetFiltersButton = page.getByTestId('jobs-clear-filters');
  await expect(resetFiltersButton).toBeVisible();
  await expect(resetFiltersButton).toBeEnabled();
});

test('User can manage access drawer settings for a workspace', async ({ page }) => {
  // A run that stopped part way may have left the person in the workspace.
  await removeTestMember(page);

  const accessTab = page
    .getByTestId('workspace-permissions-tab')
    .or(page.getByTestId('workspace-access-tab'));
  await accessTab.click();
  await expect(accessTab).toHaveAttribute('aria-selected', 'true');

  const accessContent = page
    .getByTestId('workspace-access-drawer-content')
    .or(page.getByTestId('workspace-access-tab-content'));
  const searchBox = accessContent.getByRole('textbox', { name: /search/i });
  const searchButton = accessContent.getByTestId('search-ws-access-button');
  await expect(searchBox).toBeVisible();
  await searchButton.click();
  await searchBox.fill(MEMBER_EMAIL);
  await searchButton.click();
  await expect(page).toHaveURL((url) => url.searchParams.get('workspaceAccess.q') === MEMBER_EMAIL);
  const memberRow = accessContent.getByRole('row').filter({
    has: page.getByRole('cell', { name: MEMBER_EMAIL, exact: true }),
  });
  const emptyTable = accessContent.getByTestId('datatable-empty');
  await expect(emptyTable).toHaveText(
    'No one in a group matches your search. Show all workspace members to search everyone.',
  );
  const addPersonButton = accessContent.getByTestId('add-ws-member-button');
  await expect(addPersonButton).toBeVisible();
  await addPersonButton.click();
  const emailDropdown = page.getByRole('button', { name: 'Email' });

  await expect(emailDropdown).toBeVisible();
  await expect(emailDropdown).toContainText('Email');
  await emailDropdown.click();
  // Expected dropdown values
  const expectedOptions = ['Email', 'First name', 'Last name', 'GUID'];

  // Get all dropdown options
  const dropdownOptions = page.getByRole('listbox').getByRole('option');

  // Verify option count
  await expect(dropdownOptions).toHaveCount(4);

  // Verify each option
  for (const option of expectedOptions) {
    await expect(page.getByRole('option', { name: option })).toBeVisible();
  }
  await expect(page.getByRole('option', { name: 'Email' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.getByRole('option', { name: 'Email', exact: true }).click();
  await page.getByTestId('user-search-input').fill(MEMBER_SEARCH);

  await page.getByRole('option', { name: MEMBER_EMAIL }).click();
  await expect(page.getByTestId('member-submit-button')).not.toBeEnabled();

  const administrCheckbox = page
    .getByTestId('workspace-member-add-form')
    .getByRole('checkbox', { name: 'Form administrators', exact: true });
  await expect(administrCheckbox).toBeVisible();
  const submittersCheckbox = page.getByRole('checkbox', { name: 'Form submitters', exact: true });
  const submittersLabel = page
    .getByTestId('workspace-member-add-form')
    .getByText('Form submitters', { exact: true });
  await expect(submittersCheckbox).toBeVisible();
  await submittersLabel.click();
  //Unselect it
  await submittersLabel.click();
  await expect(page.getByText('Choose at least one group.')).toBeVisible();
  await expect(submittersCheckbox).not.toBeChecked();
  await expect(page.getByTestId('member-cancel-button')).toBeVisible();
  //select it again
  await submittersLabel.click();
  await expect(page.getByTestId('member-submit-button')).toBeEnabled();
  await page.getByTestId('member-submit-button').click();
  await expect(page.getByText(accessLabels.addSuccess, { exact: true })).toBeVisible();
  // The search is still filtered to this person, so the owner is not in these results.
  const removeMember = memberRow.getByTestId(/^remove-member-button-/);
  await expect(memberRow).toBeVisible();
  await expect(removeMember).toBeVisible();
  await expect(memberRow).toContainText('NIMJOHN');
  await expect(memberRow).toContainText('Form submitters');
  await memberRow.getByTestId(/^edit-member-button-/).click();
  const editForm = page.getByTestId('workspace-member-edit-form');
  if (await editForm.getByRole('checkbox', { name: 'Form submitters', exact: true }).isChecked()) {
    await editForm.getByText('Form submitters', { exact: true }).click();
  }
  if (
    !(await editForm
      .getByRole('checkbox', { name: 'Form administrators', exact: true })
      .isChecked())
  ) {
    await editForm.getByText('Form administrators', { exact: true }).click();
  }
  await expect(page.getByTestId('member-submit-button')).toBeEnabled();
  await page.getByTestId('member-submit-button').click();
  await expect(
    page.getByText(dictionaries.workspaces.access.updateSuccess, { exact: true }),
  ).toBeVisible();
  await expect(memberRow).toContainText('Form administrators');
  await removeMember.click();
  await page.getByTestId('confirm-modal-confirm').click();
  await expect(memberRow).not.toBeVisible();
  await expect(emptyTable).toBeVisible();

  // Remove from Groups keeps them in the workspace, as a viewer.
  const row = await searchWorkspaceMembers(page);
  await expect(row).toContainText(membersLabels.roleNames.viewer);
  await removeTestMember(page);
});

test.describe('Workspace roles', () => {
  const roleLabels = dictionaries.workspaces.roles;

  test.beforeEach(async ({ page }) => {
    const permissionsTab = page.getByTestId('workspace-permissions-tab');
    const rolesTab = permissionsTab.or(page.getByTestId('workspace-roles-tab'));
    await rolesTab.click();
    await expect(rolesTab).toHaveAttribute('aria-selected', 'true');

    if (await permissionsTab.isVisible()) {
      const rolesToggle = page
        .getByTestId('accordion-workspace-roles')
        .getByRole('button', { name: dictionaries.workspaces.rolesTab, exact: true });
      if ((await rolesToggle.getAttribute('aria-expanded')) !== 'true') await rolesToggle.click();
      await expect(rolesToggle).toHaveAttribute('aria-expanded', 'true');
    }
  });

  test('User can view a fixed workspace role', async ({ page }) => {
    const fixedRole = page.getByRole('row').filter({
      has: page.getByTestId('role-name-form_admin'),
    });
    await expect(fixedRole.getByTestId('role-type-form_admin')).toHaveText(roleLabels.types.fixed);
    await expect(fixedRole.getByTestId('role-permissions-form_admin')).toHaveText(
      roleLabels.allPermissions,
    );
    await fixedRole.getByTestId('view-role-button-form_admin').click();

    const form = page.getByTestId('workspace-role-edit-form');
    await expect(form.getByTestId('fixed-role-alert')).toBeVisible();
    await expect(form.getByRole('textbox', { name: roleLabels.name })).toBeDisabled();
    await expect(form.getByTestId('role-submit-button')).toHaveCount(0);
    await form.getByTestId('role-cancel-button').click();
    await expect(form).toBeHidden();
  });

  test('User can create and remove a custom workspace role', async ({ page }) => {
    const roleName = `E2E Role ${randomUUID().slice(0, 8)}`;
    const rolesContent = page
      .getByTestId('workspace-roles-drawer-content')
      .or(page.getByTestId('workspace-roles-tab-content'));
    await rolesContent.getByRole('textbox', { name: /search/i }).fill(roleName);
    await rolesContent.getByTestId('search-ws-roles-button').click();
    await expect(rolesContent.getByTestId('datatable-empty')).toHaveText(roleLabels.empty);
    await rolesContent.getByTestId('create-ws-role-button').click();

    const form = rolesContent.getByTestId('workspace-role-create-form');
    await form.getByRole('textbox', { name: roleLabels.name }).fill(roleName);
    const create = form.getByTestId('role-submit-button');
    await expect(create).toBeDisabled();
    await form.getByText(roleLabels.permissionNames.form_read, { exact: true }).click();
    await expect(create).toBeEnabled();

    const roleRow = rolesContent.getByRole('row').filter({
      has: page.getByRole('cell', { name: roleName, exact: true }),
    });
    try {
      await create.click();
      await expect(roleRow).toBeVisible();
      await expect(roleRow.getByTestId(/^role-type-/)).toHaveText(roleLabels.types.custom);
      await expect(roleRow.getByTestId(/^role-permissions-/)).toHaveText(
        roleLabels.permissionCountOne,
      );
    } finally {
      if (await roleRow.isVisible()) {
        await roleRow.getByTestId(/^delete-role-button-/).click();
        await page.getByTestId('confirm-modal-confirm').click();
        await expect(roleRow).toHaveCount(0);
      }
    }
  });
});

test.describe('Workspace groups', () => {
  const groupLabels = dictionaries.workspaces.groups;

  test.beforeEach(async ({ page }) => {
    const permissionsTab = page.getByTestId('workspace-permissions-tab');
    const groupsTab = permissionsTab.or(page.getByTestId('workspace-groups-tab'));
    await groupsTab.click();
    await expect(groupsTab).toHaveAttribute('aria-selected', 'true');

    if (await permissionsTab.isVisible()) {
      const groupsToggle = page
        .getByTestId('accordion-workspace-groups')
        .getByRole('button', { name: dictionaries.workspaces.groupsTab, exact: true });
      if ((await groupsToggle.getAttribute('aria-expanded')) !== 'true') await groupsToggle.click();
      await expect(groupsToggle).toHaveAttribute('aria-expanded', 'true');
    }
  });

  test('User can verify the default workspace groups', async ({ page }) => {
    const groupsContent = page
      .getByTestId('workspace-groups-drawer-content')
      .or(page.getByTestId('workspace-groups-tab-content'));
    const defaultGroups = [
      { name: 'Form administrators', role: groupLabels.roleNames.form_admin },
      { name: 'Form submitters', role: groupLabels.roleNames.form_submitter },
    ];

    for (const { name, role } of defaultGroups) {
      await groupsContent.getByRole('textbox', { name: /search/i }).fill(name);
      await groupsContent.getByTestId('search-ws-groups-button').click();
      const row = groupsContent.getByRole('row').filter({
        has: page.getByRole('cell', { name, exact: true }),
      });
      await expect(row.getByTestId(/^group-role-/)).toHaveText([role]);
      await expect(row.getByTestId(/^delete-group-button-/)).toHaveCount(0);
      await row.getByTestId(/^edit-group-button-/).click();

      const form = groupsContent.getByTestId('workspace-group-edit-form');
      await expect(form.getByTestId('system-group-alert')).toBeVisible();
      const nameInput = form.getByRole('textbox', { name: groupLabels.name });
      await expect(nameInput).toHaveValue(name);
      await expect(nameInput).toBeDisabled();
      const assignedRole = form.getByRole('checkbox', { name: role, exact: true });
      await expect(assignedRole).toBeChecked();
      await expect(assignedRole).toBeDisabled();
      await expect(form.getByTestId('group-submit-button')).toBeDisabled();
      await form.getByTestId('group-cancel-button').click();
      await expect(form).toBeHidden();
    }
  });

  test('User can add a workspace group with a role', async ({ page }) => {
    const groupName = `E2E Group ${randomUUID().slice(0, 8)}`;
    const role = groupLabels.roleNames.form_designer;
    const groupsContent = page
      .getByTestId('workspace-groups-drawer-content')
      .or(page.getByTestId('workspace-groups-tab-content'));
    await groupsContent.getByRole('textbox', { name: /search/i }).fill(groupName);
    await groupsContent.getByTestId('search-ws-groups-button').click();
    await expect(page).toHaveURL((url) => url.searchParams.get('workspaceGroups.q') === groupName);
    await expect(groupsContent.getByTestId('datatable-empty')).toHaveText(groupLabels.empty);
    await groupsContent.getByTestId('create-ws-group-button').click();

    const form = groupsContent.getByTestId('workspace-group-create-form');
    const create = form.getByTestId('group-submit-button');
    await expect(create).toBeDisabled();
    await form.getByRole('textbox', { name: groupLabels.name }).fill(groupName);
    await form.getByText(role, { exact: true }).click();
    await expect(form.getByRole('checkbox', { name: role, exact: true })).toBeChecked();
    await expect(create).toBeEnabled();

    const row = groupsContent.getByRole('row').filter({
      has: page.getByRole('cell', { name: groupName, exact: true }),
    });
    try {
      await create.click();
      await expect(row).toBeVisible();
      await expect(row.getByTestId(/^group-role-/)).toHaveText([role]);
      await expect(form).toBeHidden();
    } finally {
      if (await row.isVisible()) {
        await row.getByTestId(/^delete-group-button-/).click();
        await page.getByTestId('confirm-modal-confirm').click();
        await expect(row).toHaveCount(0);
      }
    }
  });
});
