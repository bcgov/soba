import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import en from '@/dictionaries/en.json';
import type { Dictionary } from '@/src/types/dictionary';
import { ApiError } from '@/src/shared/api/sobaHelpers';
import { WORKSPACE_ID, renderSignedIn } from './workspaceGroupsTestKit';
import { OWNER, REVIEWER, SELF, SELF_USER_ID, accessPage, member } from './workspaceAccessTestKit';

const { mockAccessApi, mockAddNotification, search, session } = vi.hoisted(() => ({
  mockAccessApi: {
    listWorkspaceAccess: vi.fn(),
    getWorkspaceAccess: vi.fn(),
    addWorkspaceAccess: vi.fn(),
    setWorkspaceAccessGroups: vi.fn(),
    setWorkspaceAccessRole: vi.fn(),
    removeWorkspaceAccess: vi.fn(),
  },
  mockAddNotification: vi.fn(),
  search: { allowed: true as boolean | null },
  /** The signed-in user's id as /me reports it; undefined until it loads. */
  session: { actorId: undefined as string | undefined },
}));

vi.mock('@/src/features/workspaces/data/accessApi', () => mockAccessApi);

vi.mock('@/src/features/user-search/data/useUserSearch', () => ({
  useUserSearchAllowed: () => search.allowed,
  useUserFromSearchWriter: () => ({ create: vi.fn() }),
}));
vi.mock('@/src/features/user-search/ui/UserSearchPicker', () => ({
  UserSearchPicker: () => <div data-testid="picker" />,
}));

vi.mock('@/src/shared/api/useCurrentUser', () => ({
  useCurrentUser: () => ({ data: session.actorId ? { actor: { id: session.actorId } } : null }),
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

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/en/workspace/ws-1',
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

import WorkspaceMembersTab from '@/src/features/workspaces/ui/WorkspaceMembersTab';

/** The tab for SELF, signed in with SELF's role unless `actorRole` says otherwise. */
const renderTab = (actorRole: string = SELF.role) =>
  renderSignedIn(
    <WorkspaceMembersTab dict={dict} workspaceId={WORKSPACE_ID} actorRole={actorRole} />,
  );

const MEMBER = member({ membershipId: 'm-member', displayLabel: 'Max Member', role: 'member' });

describe('WorkspaceMembersTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    search.allowed = true;
    session.actorId = SELF_USER_ID;
    window.history.replaceState(null, '', '/en/workspace/ws-1');
    window.sessionStorage.clear();
    mockAccessApi.listWorkspaceAccess.mockResolvedValue(
      accessPage([OWNER, SELF, MEMBER, REVIEWER]),
    );
    mockAccessApi.getWorkspaceAccess.mockResolvedValue(REVIEWER);
  });

  it('reads every member, grouped or not, and names each role', async () => {
    renderTab();

    expect(await screen.findByText('Rita Reviewer')).toBeInTheDocument();
    expect(mockAccessApi.listWorkspaceAccess).toHaveBeenCalledWith('token', WORKSPACE_ID, {
      offset: 0,
      limit: 10,
      sort: 'displayLabel:asc',
      q: '',
      include: 'all',
      locale: 'en',
    });
    expect(screen.getByText('olive@example.gov.bc.ca')).toBeInTheDocument();
    expect(screen.getByTestId('ws-member-role-m-owner')).toHaveTextContent(t.roleNames.owner);
    expect(screen.getByTestId('ws-member-role-m-self')).toHaveTextContent(t.roleNames.admin);
    expect(screen.getByTestId('ws-member-role-m-member')).toHaveTextContent(t.roleNames.member);
    expect(screen.getByTestId('ws-member-role-m-reviewer')).toHaveTextContent(t.roleNames.viewer);
    // Groups are under Form Permissions.
    expect(screen.queryByText(dict.workspaces.access.columns.groups)).not.toBeInTheDocument();
  });

  it('offers an admin no change or removal for an owner or for themselves', async () => {
    renderTab('admin');
    await screen.findByText('Rita Reviewer');

    for (const id of ['m-owner', 'm-self']) {
      expect(screen.queryByTestId(`ws-member-change-role-button-${id}`)).not.toBeInTheDocument();
      expect(screen.queryByTestId(`ws-member-remove-button-${id}`)).not.toBeInTheDocument();
    }
    for (const id of ['m-member', 'm-reviewer']) {
      expect(screen.getByTestId(`ws-member-change-role-button-${id}`)).toBeInTheDocument();
      expect(screen.getByTestId(`ws-member-remove-button-${id}`)).toBeInTheDocument();
    }
  });

  it('offers an owner a change and removal for another owner, but not for themselves', async () => {
    mockAccessApi.listWorkspaceAccess.mockResolvedValue(
      accessPage([OWNER, { ...SELF, role: 'owner' }, REVIEWER]),
    );
    renderTab('owner');
    await screen.findByText('Rita Reviewer');

    expect(screen.getByTestId('ws-member-change-role-button-m-owner')).toBeInTheDocument();
    expect(screen.getByTestId('ws-member-remove-button-m-owner')).toBeInTheDocument();
    expect(screen.queryByTestId('ws-member-change-role-button-m-self')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ws-member-remove-button-m-self')).not.toBeInTheDocument();
  });

  it('offers no change or removal until it knows who is signed in', async () => {
    session.actorId = undefined;
    renderTab('owner');
    await screen.findByText('Rita Reviewer');

    expect(screen.queryByTestId('ws-member-change-role-button-m-reviewer')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ws-member-remove-button-m-reviewer')).not.toBeInTheDocument();
  });

  it('opens the role form for the member chosen, and the add form from Add Person', async () => {
    const user = userEvent.setup();
    renderTab('owner');
    await screen.findByText('Rita Reviewer');

    await user.click(screen.getByTestId('ws-member-change-role-button-m-reviewer'));
    expect(await screen.findByTestId('ws-member-identity')).toHaveTextContent('Rita Reviewer');
    expect(mockAccessApi.getWorkspaceAccess).toHaveBeenCalledWith(
      'token',
      WORKSPACE_ID,
      REVIEWER.membershipId,
      'en',
    );

    await user.click(screen.getByTestId('ws-members-add-button'));
    expect(await screen.findByTestId('ws-member-add-form')).toBeInTheDocument();
    expect(screen.getByTestId('picker')).toBeInTheDocument();
  });

  it('offers no Add Person when user search is not allowed', async () => {
    search.allowed = false;
    renderTab('owner');
    await screen.findByText('Rita Reviewer');

    expect(screen.queryByTestId('ws-members-add-button')).not.toBeInTheDocument();
  });

  it.each([
    ['an owner, naming the role they lose', 'owner', 'Owner'],
    ['an admin, naming the role they lose', 'admin', 'Admin'],
    ['a viewer, with no role to name', 'viewer', null],
  ] as const)('asks before removing %s', async (_label, role, roleName) => {
    const user = userEvent.setup();
    mockAccessApi.listWorkspaceAccess.mockResolvedValue(accessPage([{ ...REVIEWER, role }]));
    renderTab('owner');
    await screen.findByText('Rita Reviewer');

    await user.click(screen.getByTestId('ws-member-remove-button-m-reviewer'));

    const expected = roleName
      ? t.removeConfirmRoleMessage.replace('{name}', 'Rita Reviewer').replace('{role}', roleName)
      : t.removeConfirmMessage.replace('{name}', 'Rita Reviewer');
    expect(await screen.findByTestId('confirm-modal-message')).toHaveTextContent(expected);
  });

  it('removes a person from the workspace once confirmed, then re-reads the list', async () => {
    const user = userEvent.setup();
    mockAccessApi.removeWorkspaceAccess.mockResolvedValue(undefined);
    renderTab('owner');
    await screen.findByText('Rita Reviewer');
    const readsBefore = mockAccessApi.listWorkspaceAccess.mock.calls.length;

    await user.click(screen.getByTestId('ws-member-remove-button-m-reviewer'));
    await user.click(screen.getByRole('button', { name: t.removeMember }));

    await waitFor(() =>
      expect(mockAddNotification).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'success', text: t.removeSuccess }),
      ),
    );
    expect(mockAccessApi.removeWorkspaceAccess).toHaveBeenCalledWith(
      'token',
      WORKSPACE_ID,
      REVIEWER.membershipId,
    );
    expect(mockAccessApi.listWorkspaceAccess.mock.calls.length).toBeGreaterThan(readsBefore);
  });

  it('closes the role form of a person once that person is removed', async () => {
    const user = userEvent.setup();
    mockAccessApi.removeWorkspaceAccess.mockResolvedValue(undefined);
    renderTab('owner');
    await screen.findByText('Rita Reviewer');

    await user.click(screen.getByTestId('ws-member-change-role-button-m-reviewer'));
    await screen.findByTestId('ws-member-identity');
    await user.click(screen.getByTestId('ws-member-remove-button-m-reviewer'));
    await user.click(screen.getByRole('button', { name: t.removeMember }));

    await waitFor(() =>
      expect(screen.queryByTestId('ws-member-role-form')).not.toBeInTheDocument(),
    );
  });

  it('says why a removal was refused', async () => {
    const user = userEvent.setup();
    mockAccessApi.removeWorkspaceAccess.mockRejectedValue(
      new ApiError('This workspace must keep at least one owner', 409, 'last_owner'),
    );
    renderTab('owner');
    await screen.findByText('Rita Reviewer');

    await user.click(screen.getByTestId('ws-member-remove-button-m-reviewer'));
    await user.click(screen.getByRole('button', { name: t.removeMember }));

    await waitFor(() =>
      expect(mockAddNotification).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'error', text: dict.apiErrors.last_owner }),
      ),
    );
  });
});
