import React, { act } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Provider } from 'react-redux';
import { SWRConfig } from 'swr';

const { mockGetVersionPage, getSobaForm, dict } = vi.hoisted(() => ({
  mockGetVersionPage: vi.fn(),
  getSobaForm: vi.fn(),
  dict: {
    locale: 'en',
    general: {
      loading: 'Loading...',
      version: 'Version',
      forms: 'Forms',
      sortBy: 'Sort by',
      cancel: 'Cancel',
    },
    modal: { dialogActions: 'Dialog actions' },
    dataTable: { itemName: 'items', pageOf: 'of {totalPages} page(s)' },
    header: { design: 'Design' },
    form: {
      status: 'Status',
      newVersionFrom: 'New version from',
      emptyHistory: 'No versions yet.',
      deleteVersion: 'Delete version',
      deleteVersionConfirmTitle: 'Delete draft version',
      deleteVersionConfirmMessage: 'Delete draft version {version}? This cannot be undone.',
      publish: 'Publish',
      publishVersionConfirmTitle: 'Publish version',
      publishVersionConfirmMessage: 'Publish version {version}? Another version is unpublished.',
      unpublishVersion: 'Unpublish',
      unpublishVersionConfirmTitle: 'Unpublish version',
      unpublishVersionConfirmMessage: 'Unpublish version {version}? Submissions stop.',
    },
    submission: {
      formList: { columns: { createdBy: 'Created By', createdAt: 'Created Date' } },
    },
  },
}));

vi.mock('@/src/shared/api/sobaApi', () => ({
  getSobaFormVersionPage: (...args: unknown[]) => mockGetVersionPage(...args),
  getSobaForm: (...args: unknown[]) => getSobaForm(...args),
  lookupFormVersions: async () => ({ items: [], limit: 500, truncated: false }),
}));

vi.mock('@/app/[lang]/Providers', () => ({
  useDictionary: () => dict,
}));

vi.mock('next/navigation', async () => {
  const actual = await vi.importActual<unknown>('next/navigation');
  return {
    ...(actual as Record<string, unknown>),
    useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
    usePathname: () => '/en/build/f1',
    useSearchParams: () => new URLSearchParams(''),
  };
});

import makeStore from '@/lib/store';
import { setAuthenticated, setToken } from '@/lib/slices/keycloakSlice';
import FormHistoryTab from '@/src/features/designer/ui/FormHistoryTab';
import type { Dictionary } from '@/src/types/dictionary';

const version = (id: string, versionNo: number, state = 'draft') => ({
  id,
  versionNo,
  state,
  engineSyncStatus: 'synced',
  currentRevisionNo: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
});

let store: ReturnType<typeof makeStore>;

function renderTab(
  onSelectVersion = vi.fn(),
  onRestoreVersion = vi.fn(() => Promise.resolve(true)),
  onDeleteVersion = vi.fn(() => Promise.resolve(true)),
  onPublishVersion = vi.fn(() => Promise.resolve(true)),
  onUnpublishVersion = vi.fn(() => Promise.resolve(true)),
) {
  const onNavigateToDesigner = vi.fn();
  render(
    <Provider store={store}>
      <SWRConfig
        value={{ provider: () => new Map(), dedupingInterval: 0, shouldRetryOnError: false }}
      >
        <FormHistoryTab
          dict={dict as unknown as Dictionary}
          formId="f1"
          onSelectVersion={onSelectVersion}
          onRestoreVersion={onRestoreVersion}
          onDeleteVersion={onDeleteVersion}
          onPublishVersion={onPublishVersion}
          onUnpublishVersion={onUnpublishVersion}
          onNavigateToDesigner={onNavigateToDesigner}
        />
      </SWRConfig>
    </Provider>,
  );
  return {
    onSelectVersion,
    onRestoreVersion,
    onDeleteVersion,
    onPublishVersion,
    onUnpublishVersion,
    onNavigateToDesigner,
  };
}

describe('FormHistoryTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    store = makeStore();
    store.dispatch(setToken('token'));
    store.dispatch(setAuthenticated(true));
    getSobaForm.mockResolvedValue({ id: 'f1', permissions: ['design_delete'] });
    mockGetVersionPage.mockResolvedValue({
      items: [version('v9', 9)],
      page: { offset: 0, limit: 10, total: 42 },
    });
  });

  it('asks for one page, newest version first', async () => {
    await act(async () => {
      renderTab();
    });

    await waitFor(() =>
      expect(mockGetVersionPage).toHaveBeenCalledWith('token', {
        formId: 'f1',
        offset: 0,
        limit: 10,
        sort: 'versionNo:desc',
      }),
    );
  });

  it('pages against the total the server reports', async () => {
    await act(async () => {
      renderTab();
    });

    expect(await screen.findByText(/of 5 page\(s\)/)).toBeInTheDocument();
  });

  // A column the endpoint can sort on is only reachable if its header is a control. The sort
  // itself travels in the URL, which useListQuery covers.
  it('offers the sorts the endpoint declares as headers', async () => {
    await act(async () => {
      renderTab();
    });
    await screen.findByTestId('v9-status-tag');

    expect(screen.getByRole('button', { name: 'Sort by Version' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sort by Status' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sort by Created Date' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sort by Created By' })).not.toBeInTheDocument();
  });

  // The picker carries only the newest versions, so a row further down the history is the case
  // that has to keep working.
  it('opens a version that only the table holds', async () => {
    const { onSelectVersion } = renderTab();
    await screen.findByTestId('v9-design-link');

    await userEvent.click(screen.getByTestId('v9-design-link'));

    expect(onSelectVersion).toHaveBeenCalledWith('v9');
  });

  it('leaves the user on the history when a restore creates nothing', async () => {
    const { onNavigateToDesigner } = renderTab(
      vi.fn(),
      vi.fn(() => Promise.resolve(false)),
    );
    await screen.findByTestId('v9-newVersionFrom-link');

    await userEvent.click(screen.getByTestId('v9-newVersionFrom-link'));

    expect(onNavigateToDesigner).not.toHaveBeenCalled();
  });

  it('opens the designer when a restore creates a version', async () => {
    const { onNavigateToDesigner } = renderTab();
    await screen.findByTestId('v9-newVersionFrom-link');

    await userEvent.click(screen.getByTestId('v9-newVersionFrom-link'));

    await waitFor(() => expect(onNavigateToDesigner).toHaveBeenCalled());
  });

  it('offers delete on a draft only', async () => {
    mockGetVersionPage.mockResolvedValue({
      items: [version('v9', 9), version('v8', 8, 'published')],
      page: { offset: 0, limit: 10, total: 2 },
    });
    renderTab();

    expect(await screen.findByTestId('v9-deleteVersion-link')).toBeInTheDocument();
    expect(screen.queryByTestId('v8-deleteVersion-link')).not.toBeInTheDocument();
  });

  it('offers no delete to someone who may not delete designs', async () => {
    getSobaForm.mockResolvedValue({ id: 'f1', permissions: ['form_read'] });
    renderTab();
    await screen.findByTestId('v9-status-tag');
    await waitFor(() => expect(getSobaForm).toHaveBeenCalled());

    expect(screen.queryByTestId('v9-deleteVersion-link')).not.toBeInTheDocument();
  });

  it('deletes a draft only once the person confirms', async () => {
    const { onDeleteVersion } = renderTab();
    await screen.findByTestId('v9-deleteVersion-link');

    await userEvent.click(screen.getByTestId('v9-deleteVersion-link'));

    expect(onDeleteVersion).not.toHaveBeenCalled();
    expect(screen.getByText('Delete draft version 9? This cannot be undone.')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Delete version' }));

    expect(onDeleteVersion).toHaveBeenCalledWith(expect.objectContaining({ id: 'v9' }));
    await waitFor(() =>
      expect(screen.queryByText(/This cannot be undone/)).not.toBeInTheDocument(),
    );
  });

  it('keeps the prompt open when the delete fails', async () => {
    renderTab(
      vi.fn(),
      vi.fn(() => Promise.resolve(true)),
      vi.fn(() => Promise.resolve(false)),
    );
    await screen.findByTestId('v9-deleteVersion-link');

    await userEvent.click(screen.getByTestId('v9-deleteVersion-link'));
    await userEvent.click(screen.getByRole('button', { name: 'Delete version' }));

    expect(screen.getByText('Delete draft version 9? This cannot be undone.')).toBeInTheDocument();
  });

  describe('publish and unpublish', () => {
    beforeEach(() => {
      getSobaForm.mockResolvedValue({ id: 'f1', permissions: ['form_update'] });
      mockGetVersionPage.mockResolvedValue({
        items: [
          version('v9', 9, 'draft'),
          version('v8', 8, 'published'),
          version('v7', 7, 'archived'),
        ],
        page: { offset: 0, limit: 10, total: 3 },
      });
    });

    it('offers unpublish on the published version and publish on an archived one only', async () => {
      renderTab();
      await screen.findByTestId('v8-unpublishVersion-link');

      expect(screen.getByTestId('v7-publishVersion-link')).toHaveTextContent(/^Publish$/);
      expect(screen.getByTestId('v8-unpublishVersion-link')).toHaveTextContent(/^Unpublish$/);
      expect(screen.queryByTestId('v8-publishVersion-link')).not.toBeInTheDocument();
      expect(screen.queryByTestId('v7-unpublishVersion-link')).not.toBeInTheDocument();
      expect(screen.queryByTestId('v9-publishVersion-link')).not.toBeInTheDocument();
      expect(screen.queryByTestId('v9-unpublishVersion-link')).not.toBeInTheDocument();
    });

    it('offers neither to someone without form_update', async () => {
      getSobaForm.mockResolvedValue({ id: 'f1', permissions: ['design_update'] });
      renderTab();
      await screen.findByTestId('v8-status-tag');
      await waitFor(() => expect(getSobaForm).toHaveBeenCalled());

      expect(screen.queryByTestId('v8-unpublishVersion-link')).not.toBeInTheDocument();
      expect(screen.queryByTestId('v7-publishVersion-link')).not.toBeInTheDocument();
    });

    it('unpublishes once the person confirms, and names the version', async () => {
      const { onUnpublishVersion, onPublishVersion } = renderTab();
      await screen.findByTestId('v8-unpublishVersion-link');

      await userEvent.click(screen.getByTestId('v8-unpublishVersion-link'));

      expect(onUnpublishVersion).not.toHaveBeenCalled();
      expect(screen.getByTestId('confirm-modal-message')).toHaveTextContent(
        /^Unpublish version 8\? Submissions stop\.$/,
      );

      await userEvent.click(screen.getByTestId('confirm-modal-confirm'));

      expect(onUnpublishVersion).toHaveBeenCalledTimes(1);
      expect(onUnpublishVersion).toHaveBeenCalledWith(expect.objectContaining({ id: 'v8' }));
      expect(onPublishVersion).not.toHaveBeenCalled();
      await waitFor(() => expect(screen.queryByTestId('confirm-modal-message')).toBeNull());
    });

    it('publishes an archived version once the person confirms', async () => {
      const { onPublishVersion, onUnpublishVersion } = renderTab();
      await screen.findByTestId('v7-publishVersion-link');

      await userEvent.click(screen.getByTestId('v7-publishVersion-link'));

      expect(onPublishVersion).not.toHaveBeenCalled();
      expect(screen.getByTestId('confirm-modal-message')).toHaveTextContent(
        /^Publish version 7\? Another version is unpublished\.$/,
      );

      await userEvent.click(screen.getByTestId('confirm-modal-confirm'));

      expect(onPublishVersion).toHaveBeenCalledTimes(1);
      expect(onPublishVersion).toHaveBeenCalledWith(expect.objectContaining({ id: 'v7' }));
      expect(onUnpublishVersion).not.toHaveBeenCalled();
      await waitFor(() => expect(screen.queryByTestId('confirm-modal-message')).toBeNull());
    });

    it('sends one request when confirm is pressed twice', async () => {
      const onUnpublishVersion = vi.fn(() => new Promise<boolean>(() => undefined));
      renderTab(
        vi.fn(),
        vi.fn(() => Promise.resolve(true)),
        vi.fn(() => Promise.resolve(true)),
        vi.fn(() => Promise.resolve(true)),
        onUnpublishVersion,
      );
      await screen.findByTestId('v8-unpublishVersion-link');
      await userEvent.click(screen.getByTestId('v8-unpublishVersion-link'));

      await userEvent.dblClick(screen.getByTestId('confirm-modal-confirm'));

      expect(onUnpublishVersion).toHaveBeenCalledTimes(1);
    });

    it('keeps the prompt open while the action runs and ignores Cancel', async () => {
      renderTab(
        vi.fn(),
        vi.fn(() => Promise.resolve(true)),
        vi.fn(() => Promise.resolve(true)),
        vi.fn(() => new Promise<boolean>(() => undefined)),
      );
      await screen.findByTestId('v7-publishVersion-link');
      await userEvent.click(screen.getByTestId('v7-publishVersion-link'));
      await userEvent.click(screen.getByTestId('confirm-modal-confirm'));

      await userEvent.click(screen.getByTestId('confirm-modal-cancel'));

      expect(screen.getByTestId('confirm-modal-message')).toBeInTheDocument();
      expect(screen.getByTestId('confirm-modal-confirm')).toBeDisabled();
    });

    it('keeps the prompt open and lets the person try again when the action fails', async () => {
      const onUnpublishVersion = vi
        .fn<() => Promise<boolean>>()
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(true);
      renderTab(
        vi.fn(),
        vi.fn(() => Promise.resolve(true)),
        vi.fn(() => Promise.resolve(true)),
        vi.fn(() => Promise.resolve(true)),
        onUnpublishVersion,
      );
      await screen.findByTestId('v8-unpublishVersion-link');
      await userEvent.click(screen.getByTestId('v8-unpublishVersion-link'));

      await userEvent.click(screen.getByTestId('confirm-modal-confirm'));

      await waitFor(() => expect(screen.getByTestId('confirm-modal-confirm')).toBeEnabled());
      expect(screen.getByTestId('confirm-modal-message')).toBeInTheDocument();

      await userEvent.click(screen.getByTestId('confirm-modal-confirm'));

      expect(onUnpublishVersion).toHaveBeenCalledTimes(2);
      await waitFor(() => expect(screen.queryByTestId('confirm-modal-message')).toBeNull());
    });

    it('closes the prompt on Cancel without calling the handler', async () => {
      const { onUnpublishVersion } = renderTab();
      await screen.findByTestId('v8-unpublishVersion-link');
      await userEvent.click(screen.getByTestId('v8-unpublishVersion-link'));

      await userEvent.click(screen.getByTestId('confirm-modal-cancel'));

      expect(screen.queryByTestId('confirm-modal-message')).toBeNull();
      expect(onUnpublishVersion).not.toHaveBeenCalled();
    });
  });
});
