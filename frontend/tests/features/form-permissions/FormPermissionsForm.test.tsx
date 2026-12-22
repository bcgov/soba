import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import en from '@/dictionaries/en.json';
import type { Dictionary } from '@/src/types/dictionary';
import type { FormPermissionsMember } from '@/src/types/formPermissions';
import type { UserSearchUser } from '@/src/types/userSearch';
import { ApiError } from '@/src/shared/api/sobaHelpers';
import { renderSignedIn } from '../workspaces/workspaceGroupsTestKit';
import { foundPerson } from '../workspaces/workspaceAccessTestKit';

const { mockApi, mockAddNotification, picked } = vi.hoisted(() => ({
  mockApi: {
    listFormPermissions: vi.fn(),
    listFormPermissionsGroups: vi.fn(),
    getFormPermissionsMember: vi.fn(),
    addFormPermissionsMember: vi.fn(),
    patchFormPermissionsGroups: vi.fn(),
  },
  mockAddNotification: vi.fn(),
  /** The people the stub picker reports when pressed. */
  picked: { people: [] as unknown[] },
}));

vi.mock('@/src/features/form-permissions/data/api', () => mockApi);
vi.mock('@/src/features/user-search/data/useUserSearch', () => ({
  useUserSearchAllowed: () => true,
  useUserFromSearchWriter: () => ({ create: vi.fn(), refresh: vi.fn() }),
}));

// The picker has its own tests; here it only reports the people picked.
vi.mock('@/src/features/user-search/ui/UserSearchPicker', () => ({
  UserSearchPicker: ({
    scope,
    disabled,
    onSelect,
  }: {
    scope: { kind: string; id: string };
    disabled?: boolean;
    onSelect: (users: unknown[]) => void;
  }) => (
    <div data-testid="picker" data-scope={`${scope.kind}:${scope.id}`}>
      <button type="button" disabled={disabled} onClick={() => onSelect(picked.people)}>
        pick
      </button>
    </div>
  ),
}));

vi.mock('@/lib/hooks/useKeycloak', () => ({
  useKeycloak: () => ({ authenticated: true, token: 'token', initializing: false }),
}));

vi.mock('@/lib/hooks/useNotificationStore', () => ({
  useNotificationStore: () => ({ addNotification: mockAddNotification }),
}));

const dict = { ...en, locale: 'en' } as unknown as Dictionary;
const t = dict.formPermissions;

vi.mock('@/app/[lang]/Providers', () => ({ useDictionary: () => dict }));

import FormPermissionsForm, {
  previewSources,
} from '@/src/features/form-permissions/ui/FormPermissionsForm';

const FORM_ID = 'f-1';
const ADMINS = { id: 'g-admins', name: 'Form administrators', changeable: true };
const REVIEWERS = { id: 'g-reviewers', name: 'Reviewers', changeable: true };
const SUBMITTERS = { id: 'g-submitters', name: 'Form submitters', changeable: true };
/** The choices as a caller who is not a form administrator gets them. */
const GUARDED_CHOICES = {
  items: [{ ...ADMINS, changeable: false }, REVIEWERS, SUBMITTERS],
  truncated: false,
};

const RITA: FormPermissionsMember = {
  membershipId: 'm-rita',
  userId: 'u-rita',
  displayLabel: 'Rita Reviewer',
  email: null,
  groups: [
    { ...REVIEWERS, source: 'workspace' },
    { ...SUBMITTERS, source: 'removed' },
  ],
};

const MANAGERS = { id: 'g-managers', name: 'Team managers' };

/** Rita is also in Team managers, a group past the list of choices read. */
const withGroupPastTheList = () => {
  mockApi.listFormPermissionsGroups.mockResolvedValue({
    items: [ADMINS, REVIEWERS, SUBMITTERS],
    truncated: true,
  });
  mockApi.getFormPermissionsMember.mockResolvedValue({
    ...RITA,
    groups: [...RITA.groups, { ...MANAGERS, source: 'added' }],
  });
};

const onDone = vi.fn();

const renderForm = (membershipId?: string) =>
  renderSignedIn(
    <FormPermissionsForm
      dict={dict}
      formId={FORM_ID}
      membershipId={membershipId}
      onDone={onDone}
    />,
  );

const saveButton = () => screen.getByTestId('form-member-submit-button');

const pick = async (user: ReturnType<typeof userEvent.setup>, ...people: UserSearchUser[]) => {
  picked.people = people;
  await user.click(await screen.findByRole('button', { name: 'pick' }));
};

describe('previewSources', () => {
  const choices = [ADMINS, REVIEWERS, SUBMITTERS];

  it('keeps a chosen workspace group as a default and marks an unchosen one removed', () => {
    expect(previewSources(RITA, choices, [REVIEWERS.id, SUBMITTERS.id])).toEqual([
      { ...REVIEWERS, source: 'workspace' },
      { ...SUBMITTERS, source: 'workspace' },
    ]);
    expect(previewSources(RITA, choices, [])).toEqual([
      { ...REVIEWERS, source: 'removed' },
      { ...SUBMITTERS, source: 'removed' },
    ]);
  });

  it('marks any other chosen group added, and leaves out the rest', () => {
    expect(previewSources(RITA, choices, [ADMINS.id, REVIEWERS.id])).toEqual([
      { ...ADMINS, source: 'added' },
      { ...REVIEWERS, source: 'workspace' },
      { ...SUBMITTERS, source: 'removed' },
    ]);
  });
});

describe('FormPermissionsForm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    picked.people = [];
    mockApi.listFormPermissionsGroups.mockResolvedValue({
      items: [ADMINS, REVIEWERS, SUBMITTERS],
      truncated: false,
    });
    mockApi.getFormPermissionsMember.mockResolvedValue(RITA);
    mockApi.patchFormPermissionsGroups.mockResolvedValue(RITA);
    mockApi.addFormPermissionsMember.mockResolvedValue(RITA);
  });

  it('sends only added and removed groups when saving an edit', async () => {
    const user = userEvent.setup();
    renderForm('m-rita');

    await user.click(await screen.findByRole('checkbox', { name: ADMINS.name }));
    await user.click(screen.getByRole('checkbox', { name: REVIEWERS.name }));
    await user.click(saveButton());

    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(mockApi.patchFormPermissionsGroups).toHaveBeenCalledWith('token', FORM_ID, 'm-rita', {
      add: [ADMINS.id],
      remove: [REVIEWERS.id],
    });
    expect(mockAddNotification).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'success', text: t.updateSuccess }),
    );
  });

  it('skips the request when saving an edit with no group changes', async () => {
    const user = userEvent.setup();
    renderForm('m-rita');

    await screen.findByRole('checkbox', { name: REVIEWERS.name });
    expect(screen.queryByText(t.guardedGroupsHelp, { exact: false })).not.toBeInTheDocument();
    await user.click(saveButton());

    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(mockApi.patchFormPermissionsGroups).not.toHaveBeenCalled();
  });

  it('shows how the groups will look on the form as they are ticked', async () => {
    const user = userEvent.setup();
    renderForm('m-rita');

    await user.click(await screen.findByRole('checkbox', { name: ADMINS.name }));
    await user.click(screen.getByRole('checkbox', { name: REVIEWERS.name }));

    const preview = screen.getByTestId('form-member-preview');
    expect(within(preview).getByTestId(`form-member-preview-${ADMINS.id}`)).toHaveAttribute(
      'data-source',
      'added',
    );
    expect(within(preview).getByTestId(`form-member-preview-${REVIEWERS.id}`)).toHaveAttribute(
      'data-source',
      'removed',
    );
  });

  it('may leave the person in no group on the form', async () => {
    const user = userEvent.setup();
    renderForm('m-rita');

    await user.click(await screen.findByRole('checkbox', { name: REVIEWERS.name }));
    await user.click(saveButton());

    await waitFor(() =>
      expect(mockApi.patchFormPermissionsGroups).toHaveBeenCalledWith('token', FORM_ID, 'm-rita', {
        add: [],
        remove: [REVIEWERS.id],
      }),
    );
  });

  it('keeps a group the caller may not change as it is, and says why', async () => {
    const user = userEvent.setup();
    mockApi.listFormPermissionsGroups.mockResolvedValue(GUARDED_CHOICES);
    mockApi.getFormPermissionsMember.mockResolvedValue({
      ...RITA,
      groups: [...RITA.groups, { ...ADMINS, source: 'workspace' }],
    });
    renderForm('m-rita');

    const admins = await screen.findByRole('checkbox', { name: ADMINS.name });
    expect(admins).toBeChecked();
    expect(admins).toBeDisabled();
    expect(screen.getByText(t.guardedGroupsHelp, { exact: false })).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: REVIEWERS.name }));
    await user.click(saveButton());

    await waitFor(() =>
      expect(mockApi.patchFormPermissionsGroups).toHaveBeenCalledWith('token', FORM_ID, 'm-rita', {
        add: [],
        remove: [REVIEWERS.id],
      }),
    );
  });

  it('offers no way to add people to a group the caller may not change', async () => {
    mockApi.listFormPermissionsGroups.mockResolvedValue(GUARDED_CHOICES);
    renderForm();

    expect(await screen.findByRole('checkbox', { name: ADMINS.name })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: REVIEWERS.name })).toBeEnabled();
    expect(screen.getByText(t.guardedGroupsHelp, { exact: false })).toBeInTheDocument();
  });

  it('offers the groups the person is in past the list read, for the server to judge', async () => {
    const user = userEvent.setup();
    withGroupPastTheList();
    renderForm('m-rita');

    const managers = await screen.findByRole('checkbox', { name: MANAGERS.name });
    expect(managers).toBeChecked();
    expect(managers).toBeEnabled();
    expect(screen.queryByText(t.guardedGroupsHelp, { exact: false })).not.toBeInTheDocument();
    await user.click(managers);
    await user.click(saveButton());

    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(mockApi.patchFormPermissionsGroups).toHaveBeenCalledWith('token', FORM_ID, 'm-rita', {
      add: [],
      remove: [MANAGERS.id],
    });
  });

  it('reports a refusal to change a group only form administrators change in its own words', async () => {
    const user = userEvent.setup();
    withGroupPastTheList();
    mockApi.patchFormPermissionsGroups.mockRejectedValue(
      new ApiError('Forbidden', 403, 'guarded_group_denied'),
    );
    renderForm('m-rita');

    await user.click(await screen.findByRole('checkbox', { name: MANAGERS.name }));
    await user.click(saveButton());

    await waitFor(() =>
      expect(mockAddNotification).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'error', text: dict.apiErrors.guarded_group_denied }),
      ),
    );
    expect(onDone).not.toHaveBeenCalled();
  });

  it("reports the form's last signed-in administrator refusal in its own words", async () => {
    const user = userEvent.setup();
    mockApi.patchFormPermissionsGroups.mockRejectedValue(
      new ApiError('Conflict', 409, 'form_admin_required'),
    );
    renderForm('m-rita');

    await user.click(await screen.findByRole('checkbox', { name: REVIEWERS.name }));
    await user.click(saveButton());

    await waitFor(() =>
      expect(mockAddNotification).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'error', text: dict.apiErrors.form_admin_required }),
      ),
    );
    expect(onDone).not.toHaveBeenCalled();
  });

  it('adds the people picked, through search scoped to the form, to the groups ticked', async () => {
    const user = userEvent.setup();
    renderForm();

    expect(await screen.findByTestId('picker')).toHaveAttribute('data-scope', `form:${FORM_ID}`);
    expect(screen.getByTestId('form-member-outside-workspace')).toHaveTextContent(
      t.outsideWorkspace,
    );
    await pick(user, foundPerson());
    expect(saveButton()).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: REVIEWERS.name }));
    await user.click(saveButton());

    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(mockApi.addFormPermissionsMember).toHaveBeenCalledWith('token', FORM_ID, {
      userId: 'user-found',
      groupIds: [REVIEWERS.id],
    });
    expect(mockApi.getFormPermissionsMember).not.toHaveBeenCalled();
  });

  it('disables the picker while saving and re-enables it if a save fails', async () => {
    const user = userEvent.setup();
    let rejectAdd: (err: Error) => void = () => undefined;
    mockApi.addFormPermissionsMember.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectAdd = reject;
        }),
    );
    renderForm();

    await pick(user, foundPerson());
    await user.click(screen.getByRole('checkbox', { name: REVIEWERS.name }));
    const pickButton = screen.getByRole('button', { name: 'pick' });
    expect(pickButton).toBeEnabled();

    await user.click(saveButton());
    await waitFor(() => expect(pickButton).toBeDisabled());

    await act(async () => rejectAdd(new ApiError('Request failed (500)', 500)));
    await waitFor(() => expect(pickButton).toBeEnabled());
  });

  it('on retry after a partial add, patches changed groups for earlier successes and counts only this try', async () => {
    const user = userEvent.setup();
    mockApi.addFormPermissionsMember
      .mockResolvedValueOnce(RITA)
      .mockRejectedValueOnce(new ApiError('Request failed (500)', 500))
      .mockResolvedValueOnce({ ...RITA, membershipId: 'm-other' });
    renderForm();

    await pick(
      user,
      foundPerson(),
      foundPerson({ subject: 'other', displayName: 'Other Person', sobaUserId: 'user-other' }),
    );
    await user.click(screen.getByRole('checkbox', { name: REVIEWERS.name }));
    await user.click(saveButton());
    await waitFor(() =>
      expect(mockAddNotification).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'error', text: `Other Person: ${t.addError}` }),
      ),
    );

    await user.click(screen.getByRole('checkbox', { name: ADMINS.name }));
    // Unchecking a group from the earlier try must not revoke it on retry (it may pre-date the add).
    await user.click(screen.getByRole('checkbox', { name: REVIEWERS.name }));
    await user.click(saveButton());

    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(mockApi.patchFormPermissionsGroups).toHaveBeenCalledWith(
      'token',
      FORM_ID,
      RITA.membershipId,
      { add: [ADMINS.id], remove: [] },
    );
    expect(mockAddNotification).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: 'success',
        text: t.addSuccessMany.replace('{count}', '2'),
      }),
    );
  });

  it('caps a single add at ten people and keeps $ patterns literal in alerts', async () => {
    const user = userEvent.setup();
    renderForm();

    const people = Array.from({ length: 11 }, (_, index) =>
      foundPerson({ subject: `p${index}`, sobaUserId: `user-${index}` }),
    );
    await pick(user, ...people);
    await user.click(screen.getByRole('checkbox', { name: REVIEWERS.name }));
    expect(screen.getByTestId('form-member-too-many')).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();

    await pick(
      user,
      foundPerson(),
      foundPerson({ subject: 'dollar', displayName: 'Q$&A', sobaUserId: null }),
    );
    expect(screen.getByTestId('form-member-not-signed-in')).toHaveTextContent('Q$&A');
  });
});
