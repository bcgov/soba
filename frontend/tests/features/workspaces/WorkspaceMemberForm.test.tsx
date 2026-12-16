import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import en from '@/dictionaries/en.json';
import type { Dictionary } from '@/src/types/dictionary';
import type { UserSearchUser } from '@/src/types/userSearch';
import { ApiError } from '@/src/shared/api/sobaHelpers';
import { RevalidateButton, WORKSPACE_ID, renderSignedIn } from './workspaceGroupsTestKit';
import {
  OWNER,
  REVIEWER,
  SELF,
  SELF_USER_ID,
  accessPage,
  foundPerson,
} from './workspaceAccessTestKit';

const { mockAccessApi, mockUserSearchApi, mockAddNotification, picked } = vi.hoisted(() => ({
  mockUserSearchApi: {
    fetchUserSearchCapabilities: vi.fn(),
    searchUsers: vi.fn(),
    createUserFromSearch: vi.fn(),
  },
  mockAccessApi: {
    listWorkspaceAccess: vi.fn(),
    getWorkspaceAccess: vi.fn(),
    addWorkspaceAccess: vi.fn(),
    setWorkspaceAccessGroups: vi.fn(),
    setWorkspaceAccessRole: vi.fn(),
    removeWorkspaceAccess: vi.fn(),
  },
  mockAddNotification: vi.fn(),
  /** The people the stub picker reports when pressed. */
  picked: { people: [] as unknown[] },
}));

vi.mock('@/src/features/workspaces/data/accessApi', () => mockAccessApi);
vi.mock('@/src/features/user-search/data/api', () => mockUserSearchApi);

// The picker has its own tests; here it only reports the people picked.
vi.mock('@/src/features/user-search/ui/UserSearchPicker', () => ({
  UserSearchPicker: ({
    disabled,
    onSelect,
  }: {
    disabled?: boolean;
    onSelect: (users: unknown[]) => void;
  }) => (
    <div data-testid="picker">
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
const t = dict.workspaces.members;

vi.mock('@/app/[lang]/Providers', () => ({ useDictionary: () => dict }));

import WorkspaceMemberForm from '@/src/features/workspaces/ui/WorkspaceMemberForm';

const onDone = vi.fn();

/** The form for SELF, signed in with `actorRole`. */
const renderForm = (membershipId: string | undefined, actorRole: string) =>
  renderSignedIn(
    <WorkspaceMemberForm
      dict={dict}
      workspaceId={WORKSPACE_ID}
      membershipId={membershipId}
      actorId={SELF_USER_ID}
      actorRole={actorRole}
      onDone={onDone}
    />,
  );

const saveButton = () => screen.getByTestId('ws-member-submit-button');
const roleSelect = () => screen.getByTestId('ws-member-role-select');
const roleButton = () => within(roleSelect()).getByRole('button');

const chooseRole = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  await user.click(roleButton());
  await user.click(await screen.findByRole('option', { name }));
};

const offeredRoles = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(roleButton());
  const names = (await screen.findAllByRole('option')).map((option) => option.textContent);
  await user.keyboard('{Escape}');
  return names;
};

const pick = async (user: ReturnType<typeof userEvent.setup>, ...people: UserSearchUser[]) => {
  picked.people = people;
  await user.click(await screen.findByRole('button', { name: 'pick' }));
};

describe('WorkspaceMemberForm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    picked.people = [];
    mockAccessApi.getWorkspaceAccess.mockResolvedValue(REVIEWER);
    mockAccessApi.listWorkspaceAccess.mockResolvedValue(accessPage([]));
  });

  describe('adding people', () => {
    it.each([
      ['an admin the admin and viewer roles', 'admin', ['Admin', 'Viewer']],
      ['an owner every role they can give', 'owner', ['Owner', 'Admin', 'Viewer']],
    ])('offers %s, starting at viewer', async (_label, actorRole, names) => {
      const user = userEvent.setup();
      renderForm(undefined, actorRole);

      expect(await screen.findByTestId('ws-member-add-form')).toBeInTheDocument();
      expect(roleButton()).toHaveTextContent(t.roleNames.viewer);
      expect(await offeredRoles(user)).toEqual(names);
    });

    it('will not add before someone is picked', async () => {
      renderForm(undefined, 'owner');
      await screen.findByTestId('picker');

      expect(saveButton()).toBeDisabled();
    });

    it('adds a person with the role chosen and in no group', async () => {
      const user = userEvent.setup();
      mockAccessApi.addWorkspaceAccess.mockResolvedValue(REVIEWER);
      renderForm(undefined, 'owner');

      await pick(user, foundPerson());
      await chooseRole(user, t.roleNames.owner);
      await user.click(saveButton());

      await waitFor(() => expect(onDone).toHaveBeenCalled());
      expect(mockAccessApi.addWorkspaceAccess).toHaveBeenCalledWith('token', WORKSPACE_ID, {
        userId: 'user-found',
        role: 'owner',
      });
      expect(mockAccessApi.setWorkspaceAccessGroups).not.toHaveBeenCalled();
      expect(mockAddNotification).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'success', text: t.addSuccess }),
      );
    });

    it('keeps the role once an add has saved someone, and adds the rest with it', async () => {
      const user = userEvent.setup();
      mockAccessApi.addWorkspaceAccess
        .mockResolvedValueOnce(REVIEWER)
        .mockRejectedValueOnce(new ApiError('Request failed (500)', 500))
        .mockResolvedValueOnce({ ...REVIEWER, membershipId: 'm-other' });
      renderForm(undefined, 'owner');

      await pick(
        user,
        foundPerson(),
        foundPerson({ subject: 'other', displayName: 'Other Person', sobaUserId: 'user-other' }),
      );
      await chooseRole(user, t.roleNames.admin);
      await user.click(saveButton());
      await waitFor(() => expect(roleButton()).toBeDisabled());
      expect(roleSelect()).toHaveTextContent(t.roleKeptHelp);
      expect(onDone).not.toHaveBeenCalled();

      await user.click(saveButton());

      await waitFor(() => expect(onDone).toHaveBeenCalled());
      // The one already added is not added again.
      expect(mockAccessApi.addWorkspaceAccess).toHaveBeenCalledTimes(3);
      expect(mockAccessApi.addWorkspaceAccess).toHaveBeenLastCalledWith('token', WORKSPACE_ID, {
        userId: 'user-other',
        role: 'admin',
      });
    });
  });

  describe('people picked who are already members', () => {
    /** The member foundPerson() is, an admin. */
    const FOUND_MEMBER = { ...REVIEWER, userId: 'user-found', role: 'admin' as const };
    const NEW_PERSON = foundPerson({
      subject: 'new@idir',
      displayName: 'Nia New',
      sobaUserId: 'user-new',
    });

    it('changes the role of the one person picked, starting from theirs', async () => {
      const user = userEvent.setup();
      mockAccessApi.listWorkspaceAccess.mockResolvedValue(accessPage([FOUND_MEMBER]));
      mockAccessApi.setWorkspaceAccessRole.mockResolvedValue(FOUND_MEMBER);
      renderForm(undefined, 'owner');

      await pick(user, foundPerson());
      expect(await screen.findByTestId('ws-member-existing')).toHaveTextContent(t.existingOne);
      expect(roleButton()).toHaveTextContent(t.roleNames.admin);
      // Nothing to save until the role changes.
      expect(saveButton()).toBeDisabled();
      await chooseRole(user, t.roleNames.viewer);
      await user.click(saveButton());

      await waitFor(() => expect(onDone).toHaveBeenCalled());
      expect(mockAccessApi.setWorkspaceAccessRole).toHaveBeenCalledWith(
        'token',
        WORKSPACE_ID,
        FOUND_MEMBER.membershipId,
        'viewer',
      );
      expect(mockAccessApi.addWorkspaceAccess).not.toHaveBeenCalled();
      expect(mockAddNotification).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'success', text: t.roleSuccess }),
      );
    });

    it('will not save a member it found once a later read of the check fails, keeping the role', async () => {
      const user = userEvent.setup();
      mockAccessApi.listWorkspaceAccess.mockResolvedValue(accessPage([FOUND_MEMBER]));
      renderSignedIn(
        <>
          <WorkspaceMemberForm
            dict={dict}
            workspaceId={WORKSPACE_ID}
            actorId={SELF_USER_ID}
            actorRole="owner"
            onDone={onDone}
          />
          <RevalidateButton />
        </>,
      );

      await pick(user, foundPerson());
      await screen.findByTestId('ws-member-existing');
      await chooseRole(user, t.roleNames.viewer);
      expect(saveButton()).toBeEnabled();
      mockAccessApi.listWorkspaceAccess.mockRejectedValue(
        new ApiError('Request failed (500)', 500),
      );
      await user.click(screen.getByRole('button', { name: 'revalidate' }));

      expect(await screen.findByTestId('ws-member-existing-error')).toHaveTextContent(
        t.existingLoadError,
      );
      expect(saveButton()).toBeDisabled();
      expect(roleButton()).toHaveTextContent(t.roleNames.viewer);
    });

    it("will not change an owner's role when an admin picks them, and says why", async () => {
      const user = userEvent.setup();
      mockAccessApi.listWorkspaceAccess.mockResolvedValue(
        accessPage([{ ...FOUND_MEMBER, role: 'owner' }]),
      );
      renderForm(undefined, 'admin');

      await pick(user, foundPerson());
      await screen.findByTestId('ws-member-existing');
      expect(roleButton()).toBeDisabled();
      expect(roleSelect()).toHaveTextContent(t.roleOwnerHelp);
      expect(saveButton()).toBeDisabled();
    });

    it('keeps the role of a member picked with others, and adds only the others', async () => {
      const user = userEvent.setup();
      mockAccessApi.listWorkspaceAccess.mockResolvedValue(accessPage([FOUND_MEMBER]));
      mockAccessApi.addWorkspaceAccess.mockResolvedValue({ ...REVIEWER, membershipId: 'm-new' });
      renderForm(undefined, 'owner');

      await pick(user, foundPerson(), NEW_PERSON);
      expect(await screen.findByTestId('ws-member-existing')).toHaveTextContent('Rita Reviewer');
      expect(saveButton()).toHaveTextContent(t.add);
      await chooseRole(user, t.roleNames.viewer);
      await user.click(saveButton());

      await waitFor(() => expect(onDone).toHaveBeenCalled());
      expect(mockAccessApi.addWorkspaceAccess).toHaveBeenCalledTimes(1);
      expect(mockAccessApi.addWorkspaceAccess).toHaveBeenCalledWith('token', WORKSPACE_ID, {
        userId: 'user-new',
        role: 'viewer',
      });
      expect(mockAccessApi.setWorkspaceAccessRole).not.toHaveBeenCalled();
    });

    it('keeps the role after a partial add, for a member picked alone and for anyone added next', async () => {
      const user = userEvent.setup();
      mockAccessApi.addWorkspaceAccess
        .mockResolvedValueOnce(REVIEWER)
        .mockRejectedValueOnce(new ApiError('Request failed (500)', 500))
        .mockResolvedValueOnce({ ...REVIEWER, membershipId: 'm-new' });
      renderForm(undefined, 'owner');

      await pick(
        user,
        foundPerson(),
        foundPerson({ subject: 'other', displayName: 'Other Person', sobaUserId: 'user-other' }),
      );
      await chooseRole(user, t.roleNames.admin);
      await user.click(saveButton());
      await waitFor(() => expect(roleButton()).toBeDisabled());

      // A member picked alone is not opened for a role change while the role is kept, and the note
      // sends the user to their row rather than to picking one member.
      mockAccessApi.listWorkspaceAccess.mockResolvedValue(
        accessPage([{ ...FOUND_MEMBER, role: 'viewer' }]),
      );
      await pick(user, foundPerson());
      const note = await screen.findByTestId('ws-member-existing');
      expect(note).toHaveTextContent(t.existingRoleKept.replace('{names}', 'Rita Reviewer'));
      expect(note).not.toHaveTextContent(t.existingNoneNew.replace('{names}. ', ''));
      expect(roleButton()).toHaveTextContent(t.roleNames.admin);
      expect(saveButton()).toBeDisabled();

      mockAccessApi.listWorkspaceAccess.mockResolvedValue(accessPage([]));
      await pick(user, NEW_PERSON);
      await waitFor(() => expect(saveButton()).toBeEnabled());
      expect(roleButton()).toHaveTextContent(t.roleNames.admin);
      await user.click(saveButton());

      await waitFor(() => expect(onDone).toHaveBeenCalled());
      expect(mockAccessApi.addWorkspaceAccess).toHaveBeenLastCalledWith('token', WORKSPACE_ID, {
        userId: 'user-new',
        role: 'admin',
      });
      expect(mockAccessApi.setWorkspaceAccessRole).not.toHaveBeenCalled();
    });

    it('after a partial add, names a person it made a user for as a member, and adds only the rest', async () => {
      const user = userEvent.setup();
      mockUserSearchApi.createUserFromSearch.mockResolvedValue({
        userId: 'user-made',
        created: true,
      });
      const added: (typeof REVIEWER)[] = [];
      let otherFails = true;
      mockAccessApi.addWorkspaceAccess.mockImplementation(
        async (_token: string, _workspaceId: string, body: { userId: string; role: string }) => {
          if (body.userId === 'user-other' && otherFails) {
            otherFails = false;
            throw new ApiError('Request failed (500)', 500);
          }
          const saved = {
            ...REVIEWER,
            membershipId: `m-${body.userId}`,
            userId: body.userId,
            displayLabel: 'Mo Made',
            role: body.role as typeof REVIEWER.role,
          };
          added.push(saved);
          return saved;
        },
      );
      // As the API answers: only the users asked about.
      mockAccessApi.listWorkspaceAccess.mockImplementation(
        async (_token: string, _workspaceId: string, args: { userIds?: string[] }) =>
          accessPage(added.filter((saved) => args.userIds?.includes(saved.userId) ?? true)),
      );
      renderForm(undefined, 'owner');

      await pick(
        user,
        foundPerson({
          subject: 'made@idir',
          displayName: 'Mo Made',
          guid: 'MADEGUID',
          sobaUserId: null,
        }),
        foundPerson({ subject: 'other', displayName: 'Other Person', sobaUserId: 'user-other' }),
      );
      await chooseRole(user, t.roleNames.admin);
      await user.click(saveButton());

      expect(await screen.findByTestId('ws-member-existing')).toHaveTextContent('Mo Made');
      await waitFor(() => expect(saveButton()).toBeEnabled());
      expect(saveButton()).toHaveTextContent(t.add);

      await user.click(saveButton());

      await waitFor(() => expect(onDone).toHaveBeenCalled());
      expect(mockUserSearchApi.createUserFromSearch).toHaveBeenCalledTimes(1);
      expect(mockAccessApi.addWorkspaceAccess).toHaveBeenCalledTimes(3);
      expect(mockAccessApi.addWorkspaceAccess).toHaveBeenLastCalledWith('token', WORKSPACE_ID, {
        userId: 'user-other',
        role: 'admin',
      });
      expect(mockAccessApi.setWorkspaceAccessRole).not.toHaveBeenCalled();
    });

    it('will not save when everyone picked is already a member', async () => {
      const user = userEvent.setup();
      mockAccessApi.listWorkspaceAccess.mockResolvedValue(
        accessPage([FOUND_MEMBER, { ...REVIEWER, membershipId: 'm-new', userId: 'user-new' }]),
      );
      renderForm(undefined, 'owner');

      await pick(user, foundPerson(), NEW_PERSON);
      const note = await screen.findByTestId('ws-member-existing');
      expect(note).toHaveTextContent(t.existingNoneNew.replace('{names}. ', ''));
      expect(note).not.toHaveTextContent(t.existingMany.replace('{names}. ', ''));
      expect(saveButton()).toBeDisabled();
    });
  });

  describe('changing a role', () => {
    it('changes the role of the member as read now', async () => {
      const user = userEvent.setup();
      mockAccessApi.setWorkspaceAccessRole.mockResolvedValue(REVIEWER);
      renderForm(REVIEWER.membershipId, 'owner');

      expect(await screen.findByTestId('ws-member-identity')).toHaveTextContent('Rita Reviewer');
      expect(roleButton()).toHaveTextContent(t.roleNames.viewer);
      // Nothing to save until the role changes.
      expect(saveButton()).toBeDisabled();
      await chooseRole(user, t.roleNames.admin);
      await user.click(saveButton());

      await waitFor(() => expect(onDone).toHaveBeenCalled());
      expect(mockAccessApi.setWorkspaceAccessRole).toHaveBeenCalledWith(
        'token',
        WORKSPACE_ID,
        REVIEWER.membershipId,
        'admin',
      );
      expect(mockAccessApi.setWorkspaceAccessGroups).not.toHaveBeenCalled();
      expect(mockAddNotification).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'success', text: t.roleSuccess }),
      );
    });

    it('shows a member their legacy member role, offering only the roles they can be given', async () => {
      const user = userEvent.setup();
      mockAccessApi.getWorkspaceAccess.mockResolvedValue({ ...REVIEWER, role: 'member' });
      renderForm(REVIEWER.membershipId, 'admin');

      await screen.findByTestId('ws-member-identity');
      expect(roleButton()).toHaveTextContent(t.roleNames.member);
      await user.click(roleButton());
      const options = await screen.findAllByRole('option');
      expect(options.map((option) => option.textContent)).toEqual(['Admin', 'Member', 'Viewer']);
      expect(
        options
          .filter((option) => option.getAttribute('aria-disabled') === 'true')
          .map((o) => o.textContent),
      ).toEqual(['Member']);
    });

    it.each([
      ['their own role', SELF, 'admin', 'roleOwnHelp'],
      ["an owner's role, as an admin", OWNER, 'admin', 'roleOwnerHelp'],
      ['their own role, as an owner', { ...SELF, role: 'owner' }, 'owner', 'roleOwnHelp'],
    ] as const)('will not change %s, and says why', async (_label, current, actorRole, help) => {
      mockAccessApi.getWorkspaceAccess.mockResolvedValue(current);
      renderForm(current.membershipId, actorRole);

      await screen.findByTestId('ws-member-identity');
      expect(roleButton()).toBeDisabled();
      expect(roleButton()).toHaveTextContent(t.roleNames[current.role]);
      expect(roleSelect()).toHaveTextContent(t[help]);
      expect(saveButton()).toBeDisabled();
    });

    it('says why a role change was refused, and keeps the form open', async () => {
      const user = userEvent.setup();
      mockAccessApi.setWorkspaceAccessRole.mockRejectedValue(
        new ApiError('This workspace must keep at least one owner', 409, 'last_owner'),
      );
      mockAccessApi.getWorkspaceAccess.mockResolvedValue({ ...REVIEWER, role: 'owner' });
      renderForm(REVIEWER.membershipId, 'owner');

      await screen.findByTestId('ws-member-identity');
      await chooseRole(user, t.roleNames.viewer);
      await user.click(saveButton());

      await waitFor(() =>
        expect(mockAddNotification).toHaveBeenCalledWith(
          expect.objectContaining({ type: 'error', text: dict.apiErrors.last_owner }),
        ),
      );
      expect(onDone).not.toHaveBeenCalled();
      expect(saveButton()).toBeEnabled();
    });

    it('says the person could not be read rather than showing a role', async () => {
      mockAccessApi.getWorkspaceAccess.mockRejectedValue(new ApiError('Request failed (500)', 500));
      renderForm(REVIEWER.membershipId, 'owner');

      expect(await screen.findByTestId('ws-member-load-error')).toBeInTheDocument();
      expect(screen.queryByTestId('ws-member-role-select')).not.toBeInTheDocument();
    });
  });
});
