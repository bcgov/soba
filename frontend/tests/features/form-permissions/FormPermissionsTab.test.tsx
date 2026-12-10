import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import en from '@/dictionaries/en.json';
import type { Dictionary } from '@/src/types/dictionary';
import type { FormPermissionsMember } from '@/src/types/formPermissions';
import { renderSignedIn } from '../workspaces/workspaceGroupsTestKit';

const { mockApi, mockAddNotification, search } = vi.hoisted(() => ({
  mockApi: {
    listFormPermissions: vi.fn(),
    listFormPermissionsGroups: vi.fn(),
    getFormPermissionsMember: vi.fn(),
    addFormPermissionsMember: vi.fn(),
    patchFormPermissionsGroups: vi.fn(),
  },
  mockAddNotification: vi.fn(),
  search: { allowed: true as boolean | null },
}));

vi.mock('@/src/features/form-permissions/data/api', () => mockApi);

vi.mock('@/src/features/user-search/data/useUserSearch', () => ({
  useUserSearchAllowed: () => search.allowed,
  useUserFromSearchWriter: () => ({ create: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('@/src/features/user-search/ui/UserSearchPicker', () => ({
  UserSearchPicker: () => <div data-testid="picker" />,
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

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/en/form/f-1',
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

import FormPermissionsTab from '@/src/features/form-permissions/ui/FormPermissionsTab';

const FORM_ID = 'f-1';

const RITA: FormPermissionsMember = {
  membershipId: 'm-rita',
  userId: 'u-rita',
  displayLabel: 'Rita Reviewer',
  email: 'rita@example.gov.bc.ca',
  groups: [
    { id: 'g-admins', name: 'Form administrators', source: 'added' },
    { id: 'g-reviewers', name: 'Reviewers', source: 'workspace' },
    { id: 'g-submitters', name: 'Form submitters', source: 'removed' },
  ],
};

const page = (items: FormPermissionsMember[]) => ({
  items,
  page: { offset: 0, limit: 20, total: items.length },
  filters: {},
  sort: 'displayLabel:asc',
});

const renderTab = () => renderSignedIn(<FormPermissionsTab dict={dict} formId={FORM_ID} />);

describe('FormPermissionsTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.history.replaceState(null, '', '/');
    search.allowed = true;
    mockApi.listFormPermissions.mockResolvedValue(page([RITA]));
    mockApi.listFormPermissionsGroups.mockResolvedValue({
      items: [
        { id: 'g-admins', name: 'Form administrators' },
        { id: 'g-reviewers', name: 'Reviewers' },
        { id: 'g-submitters', name: 'Form submitters' },
      ],
      truncated: false,
    });
    mockApi.getFormPermissionsMember.mockResolvedValue(RITA);
  });

  it('says first that changes reach this form only, and what the colours mean', async () => {
    renderTab();

    const scope = screen.getByTestId('form-permissions-scope');
    expect(scope).toHaveTextContent(t.scopeTitle);
    expect(scope).toHaveTextContent(t.scopeNotice);
    const legend = screen.getByTestId('form-permissions-legend');
    for (const source of ['workspace', 'added', 'removed'] as const) {
      expect(within(legend).getByText(t.legend[source])).toBeInTheDocument();
    }
    // Shown below the toolbar, and read out as the search box's description.
    expect(
      within(screen.getByTestId('search-form-permissions-text')).getByRole('textbox'),
    ).toHaveAccessibleDescription(t.searchHelp);
    // The notice and the legend come before the table.
    const table = await screen.findByRole('table');
    expect(scope.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(legend.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows each person's groups as chips coded by source, said to a screen reader too", async () => {
    renderTab();

    const added = await screen.findByTestId('form-member-group-m-rita-g-admins');
    expect(added).toHaveAttribute('data-source', 'added');
    expect(added).toHaveTextContent(`+Form administrators(${t.sources.added})`);
    expect(screen.getByTestId('form-member-group-m-rita-g-reviewers')).toHaveAttribute(
      'data-source',
      'workspace',
    );
    const removed = screen.getByTestId('form-member-group-m-rita-g-submitters');
    expect(removed).toHaveAttribute('data-source', 'removed');
    expect(removed).toHaveTextContent(`−Form submitters(${t.sources.removed})`);
  });

  it('searches the server with the term the user submits', async () => {
    const user = userEvent.setup();
    const view = renderTab();
    await screen.findByText('Rita Reviewer');

    await user.type(screen.getByRole('textbox', { name: /search/i }), 'submission_read');
    await user.click(screen.getByTestId('search-form-permissions-button'));
    // The stand-in search params do not see the URL the list wrote until a render.
    await view.rerender();

    await waitFor(() =>
      expect(mockApi.listFormPermissions).toHaveBeenLastCalledWith(
        'token',
        FORM_ID,
        expect.objectContaining({ q: 'submission_read' }),
      ),
    );
  });

  it('opens Edit User Groups for the row, starting from their groups on the form', async () => {
    const user = userEvent.setup();
    renderTab();

    await user.click(await screen.findByTestId('edit-form-member-button-m-rita'));

    const form = await screen.findByTestId('form-member-edit-form');
    expect(within(form).getByRole('heading', { name: t.editGroups })).toBeInTheDocument();
    expect(
      await within(form).findByRole('checkbox', { name: 'Form administrators' }),
    ).toBeChecked();
    expect(within(form).getByRole('checkbox', { name: 'Reviewers' })).toBeChecked();
    expect(within(form).getByRole('checkbox', { name: 'Form submitters' })).not.toBeChecked();
    expect(mockApi.getFormPermissionsMember).toHaveBeenCalledWith('token', FORM_ID, 'm-rita', 'en');
  });

  it('offers Add Person only where user search is on', async () => {
    search.allowed = false;
    renderTab();
    await screen.findByText('Rita Reviewer');
    expect(screen.queryByTestId('add-form-member-button')).not.toBeInTheDocument();
  });

  it('says so when no one is in a group on the form', async () => {
    mockApi.listFormPermissions.mockResolvedValue(page([]));
    renderTab();
    expect(await screen.findByText(t.empty)).toBeInTheDocument();
  });
});
