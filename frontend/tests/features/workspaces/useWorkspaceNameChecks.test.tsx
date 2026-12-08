import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { SWRConfig } from 'swr';
import makeStore from '@/lib/store';
import { setAuthenticated, setToken } from '@/lib/slices/keycloakSlice';

const { mockApi } = vi.hoisted(() => ({
  mockApi: { checkWorkspaceGroupName: vi.fn(), checkWorkspaceRoleName: vi.fn() },
}));
vi.mock('@/src/features/workspaces/data/api', () => mockApi);

import { useWorkspaceGroupNameCheck } from '@/src/features/workspaces/data/useWorkspaceGroupNameCheck';
import { useWorkspaceRoleNameCheck } from '@/src/features/workspaces/data/useWorkspaceRoleNameCheck';

const LABELS = { checking: 'Checking…', available: 'Available', unavailable: 'Unavailable' };

// The real store, and one SWR cache shared by every check in a test, as the forms share it.
let store: ReturnType<typeof makeStore>;
let cache: Map<string, unknown>;

function wrapper({ children }: { children: React.ReactNode }) {
  return (
    <Provider store={store}>
      <SWRConfig
        value={{
          provider: () => cache as never,
          dedupingInterval: 0,
          shouldRetryOnError: false,
          revalidateOnFocus: false,
        }}
      >
        {children}
      </SWRConfig>
    </Provider>
  );
}

describe('workspace name checks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    store = makeStore();
    store.dispatch(setToken('token-1'));
    store.dispatch(setAuthenticated(true));
    cache = new Map();
  });

  // "Reviewers" exists: a new group can't take its name, but Reviewers can be renamed to it.
  it('keeps a create check and a rename check of the same group name apart', async () => {
    mockApi.checkWorkspaceGroupName.mockImplementation(
      async (_token: string, _ws: string, params: { excludeId?: string }) => ({
        available: params.excludeId === 'g1',
      }),
    );
    const { result } = renderHook(
      () => ({
        create: useWorkspaceGroupNameCheck('reviewers', 'ws1', undefined, LABELS),
        rename: useWorkspaceGroupNameCheck(
          'reviewers',
          'ws1',
          { id: 'g1', name: 'Reviewers' },
          LABELS,
        ),
      }),
      { wrapper },
    );

    await waitFor(() => expect(result.current.create.status).toBe('unavailable'));
    await waitFor(() => expect(result.current.rename.status).toBe('available'));
    expect(mockApi.checkWorkspaceGroupName).toHaveBeenCalledWith('token-1', 'ws1', {
      name: 'reviewers',
      excludeId: 'g1',
    });
  });

  it('keeps a create check and a rename check of the same role name apart', async () => {
    mockApi.checkWorkspaceRoleName.mockImplementation(
      async (_token: string, _ws: string, params: { excludeCode?: string }) => ({
        available: params.excludeCode === 'custom-1',
      }),
    );
    const { result } = renderHook(
      () => ({
        create: useWorkspaceRoleNameCheck('auditor', 'ws1', undefined, LABELS),
        rename: useWorkspaceRoleNameCheck(
          'auditor',
          'ws1',
          { roleCode: 'custom-1', name: 'Auditor' },
          LABELS,
        ),
      }),
      { wrapper },
    );

    await waitFor(() => expect(result.current.create.status).toBe('unavailable'));
    await waitFor(() => expect(result.current.rename.status).toBe('available'));
  });

  it('checks nothing without a workspace, as for a system group', () => {
    const { result } = renderHook(
      () => useWorkspaceGroupNameCheck('Form administrators', null, undefined, LABELS),
      { wrapper },
    );

    expect(result.current.status).toBeNull();
    expect(result.current.blocksSave).toBe(false);
    expect(mockApi.checkWorkspaceGroupName).not.toHaveBeenCalled();
  });
});
