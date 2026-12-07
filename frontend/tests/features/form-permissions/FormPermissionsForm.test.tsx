import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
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
    setFormPermissionsGroups: vi.fn(),
  },
  mockAddNotification: vi.fn(),
  /** The people the stub picker reports when pressed. */
  picked: { people: [] as unknown[] },
}));

vi.mock('@/src/features/form-permissions/data/api', () => mockApi);
vi.mock('@/src/features/user-search/data/useUserSearch', () => ({
  useUserSearchAllowed: () => true,
  useUserFromSearchWriter: () => ({ create: vi.fn() }),
}));

// The picker has its own tests; here it only reports the people picked.
vi.mock('@/src/features/user-search/ui/UserSearchPicker', () => ({
  UserSearchPicker: ({
    scope,
    onSelect,
  }: {
    scope: { kind: string; id: string };
    onSelect: (users: unknown[]) => void;
  }) => (
    <div data-testid="picker" data-scope={`${scope.kind}:${scope.id}`}>
      <button type="button" onClick={() => onSelect(picked.people)}>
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
const ADMINS = { id: 'g-admins', name: 'Form administrators' };
const REVIEWERS = { id: 'g-reviewers', name: 'Reviewers' };
const SUBMITTERS = { id: 'g-submitters', name: 'Form submitters' };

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
    mockApi.setFormPermissionsGroups.mockResolvedValue(RITA);
    mockApi.addFormPermissionsMember.mockResolvedValue(RITA);
  });

  it('saves the groups ticked as the person groups on the form', async () => {
    const user = userEvent.setup();
    renderForm('m-rita');

    await user.click(await screen.findByRole('checkbox', { name: ADMINS.name }));
    await user.click(screen.getByRole('checkbox', { name: REVIEWERS.name }));
    await user.click(saveButton());

    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(mockApi.setFormPermissionsGroups).toHaveBeenCalledWith('token', FORM_ID, 'm-rita', [
      ADMINS.id,
    ]);
    expect(mockAddNotification).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'success', text: t.updateSuccess }),
    );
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
      expect(mockApi.setFormPermissionsGroups).toHaveBeenCalledWith('token', FORM_ID, 'm-rita', []),
    );
  });

  it("reports the form's last signed-in administrator refusal in its own words", async () => {
    const user = userEvent.setup();
    mockApi.setFormPermissionsGroups.mockRejectedValue(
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
});
