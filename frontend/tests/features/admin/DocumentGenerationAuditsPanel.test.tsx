import React, { act } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Provider } from 'react-redux';
import { SWRConfig } from 'swr';

const { mockFetchAudits, mockAddNotification } = vi.hoisted(() => ({
  mockFetchAudits: vi.fn(),
  mockAddNotification: vi.fn(),
}));

vi.mock('@/lib/hooks/useKeycloak', () => ({
  useKeycloak: () => ({ authenticated: true, initializing: false, token: 'token' }),
}));

vi.mock('@/lib/hooks/useNotificationStore', () => ({
  useNotificationStore: () => ({ addNotification: mockAddNotification }),
}));

vi.mock('@/src/shared/api/sobaApiAdmin', () => ({
  fetchDocumentGenerationAudits: (...args: unknown[]) => mockFetchAudits(...args),
}));

vi.mock('@/app/[lang]/Providers', () => ({
  useDictionary: () => ({
    locale: 'en',
    general: { loading: 'Loading', search: 'Search', clearFilters: 'Reset Filters' },
    dataTable: {
      emptyMessage: 'No items found.',
      loadingMessage: 'Loading...',
      itemName: 'items',
      itemsPerPage: 'Items per page:',
      itemsPerPageAria: 'Items per page',
      pageAria: 'Page',
      pageOf: 'of {totalPages} page(s)',
      previousPage: 'Previous page',
      nextPage: 'Next page',
      of: 'of',
    },
    admin: {
      audits: {
        heading: 'Document generation',
        intro: 'Recent document generation calls for a workspace or form.',
        workspaceIdLabel: 'Workspace ID',
        formIdLabel: 'Form ID',
        invalidId: 'Enter the full ID.',
        prompt: 'Enter a workspace or form ID to view recent activity.',
        empty: 'No document generation activity found.',
        loadError: 'Failed to load document generation activity.',
        columns: {
          createdAt: 'When',
          outcome: 'Outcome',
          mode: 'Mode',
          backend: 'Backend',
          duration: 'Duration',
          detail: 'Detail',
          submission: 'Submission',
        },
      },
    },
  }),
}));

import makeStore from '@/lib/store';
import { setAuthenticated, setToken } from '@/lib/slices/keycloakSlice';
import { DocumentGenerationAuditsPanel } from '@/src/features/admin/ui/DocumentGenerationAuditsPanel';
import { SEARCH_PAUSE_MS } from '@/src/shared/list/useListQuery';

let store: ReturnType<typeof makeStore>;

vi.mock('next/navigation', async () => {
  const actual = await vi.importActual<unknown>('next/navigation');
  return {
    ...(actual as Record<string, unknown>),
    useRouter: () => ({ push: vi.fn() }),
    usePathname: () => '/en/admin',
    useSearchParams: () => new URLSearchParams(''),
  };
});

const WORKSPACE_ID = '01a059a2-5782-75ee-b107-1d1eeceb4871';

const renderPanel = async () => {
  await act(async () => {
    render(
      <Provider store={store}>
        <SWRConfig
          value={{ provider: () => new Map(), dedupingInterval: 0, shouldRetryOnError: false }}
        >
          <DocumentGenerationAuditsPanel />
        </SWRConfig>
      </Provider>,
    );
  });
};

describe('DocumentGenerationAuditsPanel', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    store = makeStore();
    store.dispatch(setToken('token'));
    store.dispatch(setAuthenticated(true));
    mockFetchAudits.mockResolvedValue({ items: [], page: { offset: 0, limit: 10, total: 0 } });
  });

  it('has no Search button and prompts for an id', async () => {
    await renderPanel();

    expect(screen.queryByRole('button', { name: 'Search' })).not.toBeInTheDocument();
    expect(
      screen.getByText('Enter a workspace or form ID to view recent activity.'),
    ).toBeInTheDocument();
  });

  it('searches on a single scope id once typing pauses', async () => {
    await renderPanel();

    await userEvent.type(screen.getByLabelText('Workspace ID'), WORKSPACE_ID);

    await waitFor(() => {
      expect(mockFetchAudits).toHaveBeenCalledWith(
        'token',
        expect.objectContaining({ workspaceId: WORKSPACE_ID, formId: undefined }),
      );
    });
  });

  // A malformed id would 400 the whole call, so a partial one counts as empty and is not sent.
  it('searches on the full id and leaves out a partial one', async () => {
    await renderPanel();

    await userEvent.type(screen.getByLabelText('Workspace ID'), WORKSPACE_ID);
    await userEvent.type(screen.getByLabelText('Form ID'), 'not-a-uuid');

    expect(screen.getByText('Enter the full ID.')).toBeInTheDocument();
    await waitFor(() => {
      expect(mockFetchAudits).toHaveBeenCalledWith(
        'token',
        expect.objectContaining({ workspaceId: WORKSPACE_ID, formId: undefined }),
      );
    });
    expect(mockFetchAudits.mock.calls.every(([, query]) => !query.formId)).toBe(true);
  });

  it('does not search while the only id is partial', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await renderPanel();

    await user.type(screen.getByLabelText('Form ID'), 'not-a-uuid');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SEARCH_PAUSE_MS);
    });

    expect(mockFetchAudits).not.toHaveBeenCalled();
    expect(
      screen.getByText('Enter a workspace or form ID to view recent activity.'),
    ).toBeInTheDocument();
  });

  it('prompts again once both fields are emptied', async () => {
    await renderPanel();

    const field = screen.getByLabelText('Workspace ID');
    await userEvent.type(field, WORKSPACE_ID);
    await screen.findByText('No document generation activity found.');
    await userEvent.clear(field);

    expect(
      await screen.findByText('Enter a workspace or form ID to view recent activity.'),
    ).toBeInTheDocument();
  });

  it('empties the fields on Reset and prompts again', async () => {
    await renderPanel();

    await userEvent.type(screen.getByLabelText('Workspace ID'), WORKSPACE_ID);
    await screen.findByText('No document generation activity found.');
    await userEvent.click(screen.getByTestId('audits-clear-filters'));

    expect(screen.getByLabelText('Workspace ID')).toHaveValue('');
    expect(
      screen.getByText('Enter a workspace or form ID to view recent activity.'),
    ).toBeInTheDocument();
  });

  // An empty table reads as "no activity", which is a different answer from "the call failed".
  it('reports a failed search instead of showing an empty table', async () => {
    mockFetchAudits.mockRejectedValue(new Error('Invalid request query'));

    await renderPanel();

    await userEvent.type(screen.getByLabelText('Workspace ID'), WORKSPACE_ID);

    expect(
      await screen.findByText(/Failed to load document generation activity\./),
    ).toBeInTheDocument();
    expect(screen.queryByText('No document generation activity found.')).not.toBeInTheDocument();
  });
});
