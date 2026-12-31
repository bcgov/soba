import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Webform } from '@formio/js';
import en from '@/dictionaries/en.json';

// Set per test: whether the user is signed in, and the query string the page was opened with.
const session = vi.hoisted(() => ({ authenticated: true, search: '', path: '' }));

vi.mock('@/lib/hooks/useKeycloak', () => ({
  useKeycloak: () => ({
    authenticated: session.authenticated,
    token: session.authenticated ? 'token' : null,
    initializing: false,
  }),
}));

vi.mock('@/app/[lang]/Providers', () => ({
  useDictionary: () => ({
    ...en,
    form: {
      loading: 'Loading',
      previewSubmissionDisabled: 'Submission during a preview is disabled.',
      apiKey: 'API Key',
      nameLabel: 'Form Name',
      descriptionLabel: 'Description',
      noActiveWorkspace: 'Select a workspace before creating a form.',
      noActiveWorkspaceError: 'Select a workspace before saving this form.',
      disclaimerRequired: 'Accept the workspace disclaimer before creating a form.',
      schemaNotAvailable: 'Form schema not available.',
      loadFormError: 'Failed to load form.',
      staleEdits: 'Your unsaved edits were made on an older version of this form.',
      discardEdits: 'Discard edits',
      loadSavedDraft: en.form.loadSavedDraft,
      loadSavedDraftError: en.form.loadSavedDraftError,
      versionOpened: en.form.versionOpened,
      publishNotReady: en.form.publishNotReady,
      publishDraftChanged: en.form.publishDraftChanged,
      publishError: en.form.publishError,
      unpublishedVersion: en.form.unpublishedVersion,
      unpublishedVersionCannotBeModified: en.form.unpublishedVersionCannotBeModified,
      unsavedChangesTitle: en.form.unsavedChangesTitle,
      unsavedChangesMessage: en.form.unsavedChangesMessage,
      unsavedChangesCannotSave: en.form.unsavedChangesCannotSave,
      unsavedChangesSave: en.form.unsavedChangesSave,
      unsavedChangesDiscard: en.form.unsavedChangesDiscard,
      unsavedChangesStay: en.form.unsavedChangesStay,
      permissionsTab: en.form.permissionsTab,
      undo: en.form.undo,
      redo: en.form.redo,
      settings: {
        formSettingsDrawerLabel: 'Form Settings',
        formKindList: { team: 'Team', public: 'Public' },
      },
    },
    general: { notAuthenticated: 'Not authed', lookupTruncated: 'Showing the first {limit}.' },
    workspaces: { workspace: 'Workspace' },
    ministries: { min1: 'Ministry 1' },
    locale: 'en',
    modal: {
      dialogActions: 'Dialog actions',
    },
    useCases: {
      application: 'Applications that will be evaluated followed by a decision',
      collection: 'Collection of Datasets, data submission',
      feedback:
        'Feedback Form to determine satisfaction, agreement, likelihood, or other qualitative questions',
      report: 'Reporting usually on a repeating schedule or event driven like follow-ups',
      registration: 'Registrations or Sign up - no evaluation',
    },
    submission: {
      error: 'Error',
      review: { listAllStatuses: 'All', statuses: {} },
      export: { button: 'Export submissions' },
    },
    team: {
      loadError: 'Error',
    },
    dataTable: {
      emptyMessage: 'Empty',
      pageOf: 'of {totalPages} page(s)',
    },
    postSubmission: { tab: 'After Submission' },
    jobs: { heading: 'Jobs' },
  }),
}));

// Whether post-submission is available, as the server would answer for the scope asked about.
const availability = vi.hoisted(() => ({ check: vi.fn() }));

vi.mock('@/src/shared/featureFlags/featureAvailability', () => ({
  fetchFeatureAvailability: availability.check,
}));

// Shows what it is given, so a test can tell the two parts' availability apart.
vi.mock('@/src/features/post-submission/ui/FormPostSubmissionTab', () => ({
  default: ({
    actionsAvailable,
    confirmation,
  }: {
    actionsAvailable?: boolean;
    confirmation?: {
      enabled: boolean;
      notifications: boolean;
    };
  }) => (
    <div
      data-testid="post-submission-content"
      data-actions={String(actionsAvailable)}
      data-confirmation={String(confirmation?.enabled)}
      data-notifications={String(confirmation?.notifications)}
    />
  ),
}));

vi.mock('@/src/features/jobs/ui/ScopedJobsTabs', () => ({
  FormJobsTab: () => <div data-testid="jobs-content" />,
}));

vi.mock('@/src/features/form-permissions/ui/FormPermissionsTab', () => ({
  default: () => <div data-testid="permissions-content" />,
}));

type Workspace = {
  id: string;
  name?: string;
  kind?: string;
  role?: string;
  disclaimerAccepted: boolean;
};
type Version = { id: string; versionNo: number; state: string };

const { mockWorkspaceState, api, builder } = vi.hoisted(() => ({
  mockWorkspaceState: {
    creatable: [{ id: 'ws1', disclaimerAccepted: true }] as Workspace[],
    formCreate: 'allowed' as string,
    versions: [] as Version[],
    // When set, the version options the lookup returns instead of every version.
    versionOptions: null as { items: Version[]; truncated: boolean } | null,
    schemas: {} as Record<string, unknown>,
  },
  // Captured so a test can simulate the user editing in the builder.
  builder: {
    onUpdateModel: null as ((model: unknown) => void) | null,
    onHistoryChange: null as ((history: unknown) => void) | null,
  },
  api: {
    saveFormVersionSchema: vi.fn(),
    publishSobaFormVersion: vi.fn(),
    createFormVersion: vi.fn(),
    createSobaFormioForm: vi.fn(),
    updateSobaForm: vi.fn().mockResolvedValue({}),
    getFormVersionSchema: vi.fn(),
    getSobaForm: vi.fn(),
    lookupFormVersions: vi.fn(),
    getSobaFormVersionPage: vi.fn(),
    lookupWorkspaces: vi.fn(),
    selectWorkspace: vi.fn((_token: string, id: string) =>
      Promise.resolve({ id, name: 'Alpha', kind: 'team', role: 'owner', disclaimerAccepted: true }),
    ),
  },
}));

vi.mock('@/src/shared/api/sobaApi', () => ({
  getSobaForm: api.getSobaForm,
  lookupFormVersions: api.lookupFormVersions,
  getSobaFormVersionPage: api.getSobaFormVersionPage,
  getSobaFormVersion: vi.fn((_token: string, id: string) =>
    Promise.resolve(mockWorkspaceState.versions.find((v) => v.id === id)),
  ),
  getFormVersionSchema: api.getFormVersionSchema,
  saveFormVersionSchema: api.saveFormVersionSchema,
  publishSobaFormVersion: api.publishSobaFormVersion,
  createFormVersion: api.createFormVersion,
  createSobaFormioForm: api.createSobaFormioForm,
  updateSobaForm: api.updateSobaForm,
  lookupWorkspaces: api.lookupWorkspaces,
  selectWorkspace: api.selectWorkspace,
  fetchCurrentUser: vi.fn(() =>
    Promise.resolve({
      capabilities: {
        canCreateWorkspace: false,
        hasWorkspaces: true,
        formCreate: mockWorkspaceState.formCreate,
        isSobaAdmin: false,
      },
    }),
  ),
}));

// Mock DynamicForm and FormDesigner components used in FormForm
type PreviewHook = (
  this: Pick<Webform, 'validate' | 'triggerChange'>,
  submission: { state?: string; data: Record<string, unknown> },
  next: (error?: unknown) => void,
) => void;
const preview = vi.hoisted(() => ({
  cancel: vi.fn(),
  beforeSubmit: null as PreviewHook | null,
  // The schema the preview was last drawn with.
  form: null as unknown,
}));
vi.mock('@/src/features/formio-v5/ui/DynamicForm', () => ({
  DynamicForm: ({
    form,
    options,
  }: {
    form: unknown;
    options: { hooks: { beforeSubmit: PreviewHook } };
  }) => {
    preview.form = form;
    preview.beforeSubmit = options.hooks.beforeSubmit;
    // Stands in for a form with no validation errors.
    const validForm = { validate: () => [], triggerChange: () => {} };
    return (
      <div data-testid="dynamic-form">
        <button
          onClick={() => options.hooks.beforeSubmit.call(validForm, { data: {} }, preview.cancel)}
        >
          Submit preview
        </button>
      </div>
    );
  },
}));

vi.mock('@bcgov/design-system-react-components', async (importOriginal) => {
  type DesignSystem = typeof import('@bcgov/design-system-react-components') & {
    Tab: React.ElementType;
    Tabs: React.ElementType;
  };
  const mod = await importOriginal<DesignSystem & { default?: DesignSystem }>();
  const actual = mod.default || mod;
  return {
    __esModule: true,
    ...actual,
    TextField: actual.TextField,
    Button: actual.Button,
    InlineAlert: actual.InlineAlert,
    Tab: actual.Tab,
    Tabs: actual.Tabs,
    Select: ({
      selectedKey,
      onSelectionChange,
      items,
      disabledKeys,
      'aria-label': ariaLabel,
      description,
      'data-testid': testId,
    }: {
      selectedKey: string;
      onSelectionChange: (newVal: unknown) => void;
      items: { id: string; label: string }[];
      disabledKeys?: string[];
      'aria-label': string;
      'data-testid': string;
      description: string;
    }) => {
      return (
        <div data-testid={testId}>
          {/* As react-aria's hidden select does, input and change both report a selection that
              differs from the selected key. */}
          <select
            value={selectedKey || ''}
            onChange={(e) => {
              if (e.target.value !== (selectedKey || '')) onSelectionChange?.(e.target.value);
            }}
            onInput={(e) => {
              const value = e.currentTarget.value;
              if (value !== (selectedKey || '')) onSelectionChange?.(value);
            }}
            aria-label={ariaLabel}
          >
            <option value="">Select...</option>
            {items?.map((item: { id: string; label: string }) => (
              <option key={item.id} value={item.id} disabled={disabledKeys?.includes(item.id)}>
                {item.label}
              </option>
            ))}
          </select>
          {description && <div>{description}</div>}
        </div>
      );
    },
  };
});

// The real FormDesigner takes its model once at mount and ignores later changes. The stub does the
// same, so a version switch that fails to remount it is visible here.
vi.mock('@/src/features/designer/ui/FormDesigner', () => {
  function FormDesignerStub({
    initialModel,
    onUpdateModel,
    onHistoryChange,
  }: {
    initialModel: unknown;
    onUpdateModel: (model: unknown) => void;
    onHistoryChange: (history: unknown) => void;
  }) {
    const [snapshot] = React.useState(() => JSON.stringify(initialModel));
    builder.onUpdateModel = onUpdateModel;
    builder.onHistoryChange = onHistoryChange;
    return <div data-testid="form-designer">{snapshot}</div>;
  }
  return { __esModule: true, default: FormDesignerStub };
});

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {} }),
  useParams: () => ({ lang: 'en' }),
  useSearchParams: () => new URLSearchParams(session.search),
  usePathname: () => session.path,
}));

import { Provider } from 'react-redux';
import { SWRConfig, useSWRConfig, type Cache } from 'swr';
import makeStore from '@/lib/store';
import { setAuthenticated, setToken } from '@/lib/slices/keycloakSlice';
import FormForm from '@/src/features/designer/ui/FormForm';
import { PageLayout } from '@/src/components/PageLayout';
import { ApiError } from '@/src/shared/api/sobaHelpers';
import { ApiErrorCodes, newFormSchema } from '@soba/lib';

let store: ReturnType<typeof makeStore>;

const newestFirst = (versions: Version[]) =>
  [...versions].sort((a, b) => b.versionNo - a.versionNo);

// `open` false closes the designer and keeps the cache, as leaving the page does.
const designerPage = (props: { formId: string }, cache: Cache, open = true) => (
  <Provider store={store}>
    <SWRConfig value={{ provider: () => cache, dedupingInterval: 0, shouldRetryOnError: false }}>
      <PageLayout headingId="designer-heading" heading="Form Designer">
        {open && <FormForm {...props} />}
      </PageLayout>
    </SWRConfig>
  </Provider>
);

async function renderForm(props: { formId: string }, cache: Cache = new Map()) {
  return render(designerPage(props, cache));
}

// Opens the preview and builds a real Form.io form, with a Submit button, on the preview's hook.
async function openPreviewWebform(
  field: Record<string, unknown>,
  submit: Record<string, unknown> = {
    type: 'button',
    key: 'submit',
    action: 'submit',
    label: 'Submit',
  },
) {
  mockWorkspaceState.versions = [{ id: 'v1', versionNo: 1, state: 'draft' }];
  await act(async () => {
    await renderForm({ formId: 'f1' });
  });
  await userEvent.click(screen.getByTestId('preview-form-button'));
  await screen.findByRole('button', { name: 'Submit preview' });

  const { Formio } = await import('@formio/js');
  const host = document.createElement('div');
  const instance = await Formio.createForm(
    host,
    { components: [field, submit] },
    { hooks: { beforeSubmit: preview.beforeSubmit } },
  );
  const submitButton = host.querySelector<HTMLButtonElement>('button[name="data[submit]"]');
  if (!submitButton) throw new Error('Form.io did not render the Submit button');
  return { dialog: screen.getByRole('dialog'), host, instance, submitButton };
}

describe('FormForm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    store = makeStore();
    store.dispatch(setToken('token'));
    store.dispatch(setAuthenticated(true));
    session.authenticated = true;
    session.search = '';
    session.path = '';
    availability.check.mockResolvedValue(false);
    mockWorkspaceState.creatable = [{ id: 'ws1', disclaimerAccepted: true }];
    mockWorkspaceState.formCreate = 'allowed';
    mockWorkspaceState.versions = [];
    mockWorkspaceState.versionOptions = null;
    mockWorkspaceState.schemas = {};
    api.getFormVersionSchema.mockImplementation((_token: string, versionId: string) =>
      Promise.resolve({
        schema: mockWorkspaceState.schemas[versionId] ?? { components: [] },
        currentRevisionNo: 0,
      }),
    );
    // The server's current version is the highest-numbered one.
    api.getSobaForm.mockImplementation(() =>
      Promise.resolve({
        id: 'f1',
        name: 'Test',
        description: '',
        permissions: ['*'],
        currentVersion: newestFirst(mockWorkspaceState.versions)[0] ?? null,
      }),
    );
    api.lookupFormVersions.mockImplementation(() =>
      Promise.resolve({
        limit: 500,
        ...(mockWorkspaceState.versionOptions ?? {
          items: newestFirst(mockWorkspaceState.versions),
          truncated: false,
        }),
      }),
    );
    api.lookupWorkspaces.mockImplementation(() =>
      Promise.resolve({ items: mockWorkspaceState.creatable, limit: 500, truncated: false }),
    );
    api.createFormVersion.mockResolvedValue({
      value: { id: 'v-new', versionNo: 3, state: 'draft' },
      created: true,
    });
    api.saveFormVersionSchema.mockImplementation((_token: string, id: string) =>
      Promise.resolve({ id, currentRevisionNo: 1 }),
    );
    api.publishSobaFormVersion.mockImplementation((_token: string, id: string, base: number) =>
      Promise.resolve({ id, currentRevisionNo: base }),
    );
    builder.onUpdateModel = null;
    builder.onHistoryChange = null;
    preview.form = null;
  });

  it('runs the designer undo and redo from the toolbar', async () => {
    await act(async () => {
      await renderForm({ formId: 'f1' });
    });
    const undoButton = await screen.findByTestId('designer-undo-button');
    const redoButton = screen.getByTestId('designer-redo-button');
    expect(undoButton).toBeDisabled();
    expect(redoButton).toBeDisabled();

    const undo = vi.fn();
    const redo = vi.fn();
    act(() =>
      builder.onHistoryChange?.({ canUndo: true, canRedo: false, isLoading: false, undo, redo }),
    );
    expect(undoButton).toBeEnabled();
    expect(redoButton).toBeDisabled();

    await userEvent.click(undoButton);
    expect(undo).toHaveBeenCalledTimes(1);
    expect(redo).not.toHaveBeenCalled();
  });

  // An undo landing mid-save would be wiped by the save's discard, leaving the canvas unsaved but clean.
  it('disables undo and redo while saving', async () => {
    await act(async () => {
      await renderForm({ formId: 'f1' });
    });
    const history = {
      canUndo: true,
      canRedo: true,
      isLoading: false,
      undo: vi.fn(),
      redo: vi.fn(),
    };
    act(() => builder.onHistoryChange?.(history));
    api.saveFormVersionSchema.mockReturnValueOnce(new Promise(() => {}));

    await userEvent.click(screen.getByTestId('save-form-button'));
    expect(screen.getByTestId('designer-undo-button')).toBeDisabled();
    expect(screen.getByTestId('designer-redo-button')).toBeDisabled();
  });

  // Saving before the builder shows the undone form would save the form from before the undo.
  it('disables save and publish while an undo loads', async () => {
    await act(async () => {
      await renderForm({ formId: 'f1' });
    });
    const history = {
      canUndo: true,
      canRedo: false,
      isLoading: true,
      undo: vi.fn(),
      redo: vi.fn(),
    };
    act(() => builder.onHistoryChange?.(history));

    expect(screen.getByTestId('save-form-button')).toBeDisabled();
    expect(screen.getByTestId('publish-form-button')).toBeDisabled();
  });

  // A preview has no submission, so an upload there would be refused and left in the browser.
  it('previews file components as read-only', async () => {
    mockWorkspaceState.versions = [{ id: 'v1', versionNo: 1, state: 'draft' }];
    mockWorkspaceState.schemas = {
      v1: {
        components: [
          { key: 'name', type: 'textfield' },
          { key: 'panel', type: 'panel', components: [{ key: 'doc', type: 'bcgov-file' }] },
        ],
      },
    };
    await act(async () => {
      await renderForm({ formId: 'f1' });
    });

    await userEvent.click(await screen.findByTestId('preview-form-button'));

    await screen.findByTestId('dynamic-form');
    expect(preview.form).toEqual({
      components: [
        { key: 'name', type: 'textfield' },
        {
          key: 'panel',
          type: 'panel',
          components: [{ key: 'doc', type: 'bcgov-file', disabled: true }],
        },
      ],
    });
  });

  it('renders designer tab content when authenticated and not initializing', async () => {
    await act(async () => {
      await renderForm({ formId: 'f1' });
    });
    // The designer area includes a form name heading; assert it renders with loaded value
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Test' })).toBeInTheDocument());
  });

  it('warns and cancels each valid preview submission', async () => {
    mockWorkspaceState.versions = [{ id: 'v1', versionNo: 1, state: 'draft' }];
    await act(async () => {
      await renderForm({ formId: 'f1' });
    });
    await userEvent.click(screen.getByTestId('preview-form-button'));
    const submit = await screen.findByRole('button', { name: 'Submit preview' });
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();

    await userEvent.click(submit);
    const firstWarning = within(dialog).getByRole('alert', {
      name: en.form.previewSubmissionDisabled,
    });
    expect(within(dialog).getByTestId('preview-submission-warning')).toContainElement(firstWarning);
    // Between the form and Close: in the footer, outside the scrolling body.
    expect(screen.getByTestId('dynamic-form').compareDocumentPosition(firstWarning)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(firstWarning.compareDocumentPosition(screen.getByTestId('close-preview-button'))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(submit).toHaveFocus();
    await userEvent.click(submit);

    expect(within(dialog).getByRole('alert', { name: en.form.previewSubmissionDisabled })).not.toBe(
      firstWarning,
    );
    expect(submit).toHaveFocus();
    expect(store.getState().notification.notifications).toEqual([]);
    expect(preview.cancel).toHaveBeenCalledTimes(2);
    expect(preview.cancel).toHaveBeenNthCalledWith(1, { silent: true });
    expect(preview.cancel).toHaveBeenNthCalledWith(2, { silent: true });
    expect(screen.getByTestId('dynamic-form')).toBeInTheDocument();

    await userEvent.click(screen.getByTestId('close-preview-button'));
    await userEvent.click(screen.getByTestId('preview-form-button'));
    expect(within(screen.getByRole('dialog')).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('cancels a valid Form.io submit and clears its spinner without losing data', async () => {
    const { dialog, host, instance, submitButton } = await openPreviewWebform({
      type: 'textfield',
      key: 'name',
      label: 'Name',
      input: true,
    });
    try {
      await instance.setSubmission({ data: { name: 'Preview answer' } });
      const onSubmit = vi.fn();
      const onSubmitDone = vi.fn();
      instance.on('submit', onSubmit);
      instance.on('submitDone', onSubmitDone);

      await act(async () => {
        fireEvent.click(submitButton);
      });
      await waitFor(() =>
        expect(within(dialog).getByRole('alert')).toHaveTextContent(
          en.form.previewSubmissionDisabled,
        ),
      );
      await waitFor(() => expect(instance.submissionInProcess).toBe(false));

      expect(onSubmit).not.toHaveBeenCalled();
      expect(onSubmitDone).not.toHaveBeenCalled();
      expect(submitButton.querySelector('.button-icon-right')).not.toBeInTheDocument();
      expect(instance.submitting).toBe(false);
      expect(instance.data).toMatchObject({ name: 'Preview answer' });
      expect(host).not.toHaveTextContent('Submission Complete');
    } finally {
      instance.destroy();
    }
  }, 15000);

  it('re-enables the new-form Submit after a valid preview submit', async () => {
    const [newFormSubmit] = newFormSchema().components;
    expect(newFormSubmit).toMatchObject({ key: 'submit', disableOnInvalid: true });
    const { dialog, instance, submitButton } = await openPreviewWebform(
      { type: 'textfield', key: 'name', label: 'Name', input: true },
      newFormSubmit,
    );
    try {
      await act(async () => {
        fireEvent.click(submitButton);
      });
      const firstWarning = await within(dialog).findByRole('alert');
      await waitFor(() => expect(submitButton).toBeEnabled());

      await act(async () => {
        fireEvent.click(submitButton);
      });
      await waitFor(() => expect(within(dialog).getByRole('alert')).not.toBe(firstWarning));
      await waitFor(() => expect(submitButton).toBeEnabled());
    } finally {
      instance.destroy();
    }
  }, 15000);

  it('shows Form.io validation errors in preview without the warning', async () => {
    const { dialog, host, instance, submitButton } = await openPreviewWebform({
      type: 'textfield',
      key: 'name',
      label: 'Name',
      input: true,
      validate: { required: true },
    });
    // Form.io scrolls to its error list; jsdom does not implement scrolling.
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    try {
      await act(async () => {
        fireEvent.click(submitButton);
      });
      await waitFor(() =>
        expect(host).toHaveTextContent('Please fix the following errors before submitting.'),
      );
      await waitFor(() => expect(instance.submissionInProcess).toBe(false));

      expect(host).toHaveTextContent('Name is required');
      expect(within(dialog).queryByTestId('preview-submission-warning')).not.toBeInTheDocument();
      expect(submitButton.querySelector('.button-icon-right')).not.toBeInTheDocument();
    } finally {
      scrollTo.mockRestore();
      instance.destroy();
    }
  }, 15000);

  it('cancels a draft save in preview without validating it', async () => {
    const { dialog, host, instance, submitButton } = await openPreviewWebform(
      { type: 'textfield', key: 'name', label: 'Name', input: true, validate: { required: true } },
      { type: 'button', key: 'submit', action: 'saveState', state: 'draft', label: 'Save Draft' },
    );
    try {
      await act(async () => {
        fireEvent.click(submitButton);
      });
      await within(dialog).findByRole('alert', { name: en.form.previewSubmissionDisabled });
      await waitFor(() => expect(instance.submissionInProcess).toBe(false));
      // Past the 100 ms change debounce, where a re-check would show the error list.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 200));
      });

      expect(host).not.toHaveTextContent('Please fix the following errors before submitting.');
      expect(host).not.toHaveTextContent('Name is required');
      expect(submitButton.querySelector('.button-icon-right')).not.toBeInTheDocument();
    } finally {
      instance.destroy();
    }
  }, 15000);

  // The form's current version is what the builder is fed.
  it('reads the schema of the current version', async () => {
    mockWorkspaceState.versions = [
      { id: 'v1', versionNo: 1, state: 'published' },
      { id: 'v2', versionNo: 2, state: 'draft' },
    ];
    await act(async () => {
      await renderForm({ formId: 'f1' });
    });

    const { getFormVersionSchema } = await import('@/src/shared/api/sobaApi');
    await waitFor(() => expect(getFormVersionSchema).toHaveBeenCalledWith('token', 'v2'));
    expect(getFormVersionSchema).not.toHaveBeenCalledWith('token', 'v1');
  });

  // The options stop at the lookup limit and their order is the endpoint's. Neither may decide
  // which version a save writes to.
  it('saves to the form current version when the options do not include it', async () => {
    mockWorkspaceState.versions = [
      { id: 'v1', versionNo: 1, state: 'published' },
      { id: 'v2', versionNo: 2, state: 'draft' },
    ];
    mockWorkspaceState.versionOptions = {
      items: [{ id: 'v1', versionNo: 1, state: 'published' }],
      truncated: true,
    };
    await act(async () => {
      await renderForm({ formId: 'f1' });
    });
    await waitFor(() => expect(screen.getByTestId('form-designer')).toBeInTheDocument());
    expect(screen.getAllByText('Showing the first 500.').length).toBeGreaterThan(0);

    await userEvent.click(screen.getByTestId('save-form-button'));
    await waitFor(() => expect(api.saveFormVersionSchema).toHaveBeenCalled());
    expect(api.saveFormVersionSchema.mock.calls[0][1]).toBe('v2');
  });

  // Someone else created v2 while v1 was open. The refused edits are kept, but they were made on v1
  // and must not be saved onto v2: they can go to a new version or be discarded.
  it('blocks saving stale edits onto the newer version after a save is refused', async () => {
    mockWorkspaceState.versions = [{ id: 'v1', versionNo: 1, state: 'draft' }];
    mockWorkspaceState.schemas = { v1: { components: [{ key: 'original' }] } };
    await act(async () => {
      await renderForm({ formId: 'f1' });
    });
    await waitFor(() => expect(screen.getByTestId('form-designer')).toHaveTextContent('original'));

    await act(async () => {
      builder.onUpdateModel?.({ components: [{ key: 'edited' }] } as never);
    });
    api.saveFormVersionSchema.mockImplementationOnce(() => {
      mockWorkspaceState.versions = [
        ...mockWorkspaceState.versions,
        { id: 'v2', versionNo: 2, state: 'draft' },
      ];
      return Promise.reject(new ApiError('Conflict', 409));
    });

    await userEvent.click(screen.getByTestId('save-form-button'));

    expect(await screen.findByTestId('page-notice-stale-edits')).toBeInTheDocument();
    expect(screen.getAllByText('Current Draft (v2)').length).toBeGreaterThan(0);
    expect(screen.getByTestId('save-form-button')).toBeDisabled();
    expect(screen.getByTestId('publish-form-button')).toBeDisabled();
    const picker = screen
      .getByTestId('form-version-select')
      .querySelector('select') as HTMLSelectElement;
    expect(picker).not.toBeDisabled();

    await userEvent.click(screen.getByTestId('page-notice-stale-edits-action'));
    await waitFor(() =>
      expect(screen.queryByTestId('page-notice-stale-edits')).not.toBeInTheDocument(),
    );
    expect(screen.getByTestId('save-form-button')).toBeEnabled();
    expect(api.saveFormVersionSchema).toHaveBeenCalledTimes(1);
  });

  describe('a draft saved elsewhere', () => {
    const field = (key: string) => ({ components: [{ key }] });
    // The saved draft, which a save must be based on.
    let saved: { schema: unknown; currentRevisionNo: number };
    const saveElsewhere = (key: string) => {
      saved = { schema: field(key), currentRevisionNo: saved.currentRevisionNo + 1 };
    };
    const edit = (key: string) =>
      act(async () => {
        builder.onUpdateModel?.(field(key));
      });
    const notices = () => store.getState().notification.notifications.map((n) => n.text);
    const designer = () => screen.getByTestId('form-designer');
    const openDraft = async (cache?: Cache) => {
      let view!: Awaited<ReturnType<typeof renderForm>>;
      await act(async () => {
        view = await renderForm({ formId: 'f1' }, cache);
      });
      await waitFor(() => expect(designer()).toBeInTheDocument());
      return view;
    };
    const pick = async (id: string) =>
      userEvent.selectOptions(
        screen.getByTestId('form-version-select').querySelector('select') as HTMLSelectElement,
        id,
      );
    // Opens the designer and returns its cache's own mutate, to read a key again from outside it.
    const openWithMutate = async () => {
      let mutate!: ReturnType<typeof useSWRConfig>['mutate'];
      const TakeMutate = () => {
        mutate = useSWRConfig().mutate;
        return null;
      };
      const cache: Cache = new Map();
      await act(async () => {
        render(
          <SWRConfig value={{ provider: () => cache }}>
            <TakeMutate />
            {designerPage({ formId: 'f1' }, cache)}
          </SWRConfig>,
        );
      });
      return mutate;
    };
    const refuseSave = async () => {
      await openDraft();
      await edit('mine');
      saveElsewhere('theirs');
      await userEvent.click(screen.getByTestId('save-form-button'));
      await screen.findByTestId('page-notice-draft-changed');
    };

    beforeEach(() => {
      saved = { schema: field('original'), currentRevisionNo: 4 };
      mockWorkspaceState.versions = [
        { id: 'v1', versionNo: 1, state: 'published' },
        { id: 'v2', versionNo: 2, state: 'draft' },
      ];
      api.getFormVersionSchema.mockImplementation((_token: string, id: string) =>
        Promise.resolve(id === 'v2' ? saved : { schema: field('from-v1'), currentRevisionNo: 9 }),
      );
      api.saveFormVersionSchema.mockImplementation(
        (_token: string, id: string, schema: unknown, base: number) => {
          if (base !== saved.currentRevisionNo) {
            return Promise.reject(new ApiError('Conflict', 409, ApiErrorCodes.schema_changed));
          }
          saved = { schema, currentRevisionNo: base + 1 };
          return Promise.resolve({ id, currentRevisionNo: saved.currentRevisionNo });
        },
      );
    });

    it('saves against the number it read, then against the one each save answers with', async () => {
      await openDraft();
      await edit('first');
      await userEvent.click(screen.getByTestId('save-form-button'));
      await waitFor(() => expect(saved).toEqual({ schema: field('first'), currentRevisionNo: 5 }));
      await waitFor(() => expect(screen.getByTestId('save-form-button')).toBeEnabled());

      await edit('second');
      await userEvent.click(screen.getByTestId('save-form-button'));
      await waitFor(() => expect(saved).toEqual({ schema: field('second'), currentRevisionNo: 6 }));
      expect(api.saveFormVersionSchema.mock.calls.map((call) => call[3])).toEqual([4, 5]);
    });

    it('keeps the edits, and offers neither save nor publish, when a save is refused', async () => {
      await refuseSave();

      expect(screen.getByTestId('page-notice-draft-changed')).toHaveTextContent(
        en.apiErrors.schema_changed,
      );
      // The notice stays until the draft is loaded, so no message repeats it.
      expect(notices()).toEqual([]);
      expect(screen.queryByTestId('page-notice-stale-edits')).not.toBeInTheDocument();
      expect(screen.getByTestId('save-form-button')).toBeDisabled();
      expect(screen.getByTestId('publish-form-button')).toBeDisabled();
      expect(saved.schema).toEqual(field('theirs'));
      await userEvent.click(screen.getByTestId('preview-form-button'));
      await waitFor(() => expect(preview.form).toMatchObject(field('mine')));
    });

    // Save works without edits, and then nothing else holds Publish back.
    it('turns publish off when a save without edits is refused', async () => {
      await openDraft();
      saveElsewhere('theirs');
      await userEvent.click(screen.getByTestId('save-form-button'));
      await screen.findByTestId('page-notice-draft-changed');

      expect(screen.getByTestId('publish-form-button')).toBeDisabled();
    });

    it('loads the saved draft over the edits, and saves on top of it', async () => {
      await refuseSave();

      await userEvent.click(screen.getByTestId('page-notice-draft-changed-action'));

      await waitFor(() => expect(designer()).toHaveTextContent('theirs'));
      expect(screen.queryByTestId('page-notice-draft-changed')).not.toBeInTheDocument();
      expect(screen.getByTestId('publish-form-button')).toBeEnabled();

      await edit('merged');
      await userEvent.click(screen.getByTestId('save-form-button'));
      await waitFor(() => expect(saved).toEqual({ schema: field('merged'), currentRevisionNo: 6 }));
    });

    it('keeps the edits when the saved draft cannot be read', async () => {
      await refuseSave();
      api.getFormVersionSchema.mockRejectedValueOnce(new Error('boom'));

      await userEvent.click(screen.getByTestId('page-notice-draft-changed-action'));

      await waitFor(() => expect(notices()).toContain(en.form.loadSavedDraftError));
      expect(screen.getByTestId('page-notice-draft-changed')).toBeInTheDocument();
      await userEvent.click(screen.getByTestId('preview-form-button'));
      await waitFor(() => expect(preview.form).toMatchObject(field('mine')));
    });

    // The draft was deleted elsewhere: its schema read is a 404, and the form names another version.
    it('opens the version the form is left with when the draft is gone', async () => {
      await refuseSave();
      mockWorkspaceState.versions = [{ id: 'v1', versionNo: 1, state: 'published' }];
      api.getFormVersionSchema.mockImplementation((_token: string, id: string) =>
        Promise.resolve(id === 'v2' ? null : { schema: field('from-v1'), currentRevisionNo: 9 }),
      );

      await userEvent.click(screen.getByTestId('page-notice-draft-changed-action'));

      await waitFor(() => expect(designer()).toHaveTextContent('from-v1'));
      expect(screen.queryByTestId('page-notice-stale-edits')).not.toBeInTheDocument();
    });

    it('offers no save on leaving, and reads the draft again on coming back', async () => {
      await refuseSave();
      await pick('v1');
      expect(await screen.findByTestId('pending-unsaved-message')).toHaveTextContent(
        en.form.unsavedChangesCannotSave,
      );
      expect(screen.queryByTestId('pending-unsaved-save')).not.toBeInTheDocument();

      await userEvent.click(screen.getByTestId('pending-unsaved-discard'));
      await waitFor(() => expect(designer()).toHaveTextContent('from-v1'));
      expect(screen.queryByTestId('page-notice-draft-changed')).not.toBeInTheDocument();

      await pick('current');
      await waitFor(() => expect(designer()).toHaveTextContent('theirs'));
      expect(screen.getByTestId('publish-form-button')).toBeEnabled();
    });

    it('reads the draft again when the designer is opened again', async () => {
      const cache: Cache = new Map();
      const view = await openDraft(cache);
      expect(designer()).toHaveTextContent('original');
      await act(async () => view.rerender(designerPage({ formId: 'f1' }, cache, false)));
      expect(screen.queryByTestId('form-designer')).not.toBeInTheDocument();
      saveElsewhere('theirs');

      await act(async () => view.rerender(designerPage({ formId: 'f1' }, cache)));

      await waitFor(() => expect(designer()).toHaveTextContent('theirs'));
      // Nothing was edited: the default form was not put in place of the schema being read.
      expect(screen.getByTestId('publish-form-button')).toBeEnabled();
    });

    // The server refuses the save because v2 is no longer a draft, or no longer the current version.
    const refuseSaveOf = (versions: Version[]) =>
      api.saveFormVersionSchema.mockImplementationOnce(() => {
        mockWorkspaceState.versions = versions;
        saveElsewhere('theirs');
        return Promise.reject(new ApiError('Form version is not a draft', 409));
      });

    it('draws the new draft when edits made on the one before it are discarded', async () => {
      await openDraft();
      await edit('mine');
      api.getFormVersionSchema.mockResolvedValue({
        schema: field('from-v3'),
        currentRevisionNo: 1,
      });
      refuseSaveOf([
        { id: 'v2', versionNo: 2, state: 'published' },
        { id: 'v3', versionNo: 3, state: 'draft' },
      ]);
      await userEvent.click(screen.getByTestId('save-form-button'));

      await userEvent.click(await screen.findByTestId('page-notice-stale-edits-action'));

      await waitFor(() => expect(designer()).toHaveTextContent('from-v3'));
      expect(screen.getByTestId('publish-form-button')).toBeEnabled();
    });

    it('shows what was published elsewhere once the refused edits are discarded', async () => {
      await openDraft();
      await edit('mine');
      refuseSaveOf([
        { id: 'v1', versionNo: 1, state: 'archived' },
        { id: 'v2', versionNo: 2, state: 'published' },
      ]);
      await userEvent.click(screen.getByTestId('save-form-button'));
      await screen.findByTestId('page-notice-published-version');
      expect(designer()).toHaveTextContent('original');

      await pick('v1');
      await userEvent.click(await screen.findByTestId('pending-unsaved-discard'));
      await waitFor(() => expect(designer()).toHaveTextContent('from-v1'));
      await pick('current');

      await waitFor(() => expect(designer()).toHaveTextContent('theirs'));
    });

    it('shows what was published elsewhere at once when the refused save had no edits', async () => {
      await openDraft();
      refuseSaveOf([
        { id: 'v1', versionNo: 1, state: 'archived' },
        { id: 'v2', versionNo: 2, state: 'published' },
      ]);

      await userEvent.click(screen.getByTestId('save-form-button'));

      await waitFor(() => expect(designer()).toHaveTextContent('theirs'));
    });

    // The save with no edits is refused while the person starts to edit the schema it sent. The
    // schema is read again under those edits, which are still based on the first read.
    it('refuses edits made on a schema that was read again under them', async () => {
      await openDraft();
      let refuse!: (error: unknown) => void;
      api.saveFormVersionSchema.mockReturnValueOnce(
        new Promise((_resolve, reject) => {
          refuse = reject;
        }),
      );
      await userEvent.click(screen.getByTestId('save-form-button'));
      await edit('mine');
      saveElsewhere('theirs');
      const reads = api.getFormVersionSchema.mock.calls.length;
      await act(async () => refuse(new ApiError('A save is already in progress', 409)));
      await waitFor(() => expect(api.getFormVersionSchema).toHaveBeenCalledTimes(reads + 1));
      await waitFor(() => expect(screen.getByTestId('save-form-button')).toBeEnabled());

      await userEvent.click(screen.getByTestId('save-form-button'));

      await screen.findByTestId('page-notice-draft-changed');
      expect(saved.schema).toEqual(field('theirs'));
    });

    it('reads the draft again when a save lands after the designer has closed', async () => {
      const cache: Cache = new Map();
      const view = await openDraft(cache);
      let land!: (value: unknown) => void;
      api.saveFormVersionSchema.mockReturnValueOnce(
        new Promise((resolve) => {
          land = resolve;
        }),
      );
      await userEvent.click(screen.getByTestId('save-form-button'));
      await act(async () => view.rerender(designerPage({ formId: 'f1' }, cache, false)));
      await act(async () => land({ id: 'v2', currentRevisionNo: 5 }));
      saveElsewhere('theirs');

      await act(async () => view.rerender(designerPage({ formId: 'f1' }, cache)));

      await waitFor(() => expect(designer()).toHaveTextContent('theirs'));
    });

    it('opens the saved draft, not the default form, when a failed read is tried again', async () => {
      api.getFormVersionSchema.mockRejectedValueOnce(new ApiError('Request failed (500)', 500));
      const mutate = await openWithMutate();
      await screen.findByTestId('designer-load-error');

      await act(async () => {
        await mutate(['form-version-schema', 'v2']);
      });

      await waitFor(() => expect(designer()).toHaveTextContent('original'));
      expect(screen.getByTestId('publish-form-button')).toBeEnabled();
    });

    it('refuses to publish a draft saved since, shows it, then publishes it', async () => {
      api.publishSobaFormVersion.mockImplementation((_token: string, id: string, base: number) => {
        if (base !== saved.currentRevisionNo) {
          return Promise.reject(new ApiError('Conflict', 409, ApiErrorCodes.schema_changed));
        }
        mockWorkspaceState.versions = [{ id: 'v2', versionNo: 2, state: 'published' }];
        return Promise.resolve({ id, currentRevisionNo: base });
      });
      await openDraft();
      saveElsewhere('theirs');

      await userEvent.click(screen.getByTestId('publish-form-button'));

      await waitFor(() => expect(designer()).toHaveTextContent('theirs'));
      expect(notices()).toEqual([en.form.publishDraftChanged]);
      expect(screen.queryByTestId('page-notice-draft-changed')).not.toBeInTheDocument();
      expect(screen.queryByTestId('page-notice-published-version')).not.toBeInTheDocument();

      const reads = api.getFormVersionSchema.mock.calls.length;
      await userEvent.click(screen.getByTestId('publish-form-button'));
      await screen.findByTestId('page-notice-published-version');
      expect(api.publishSobaFormVersion.mock.calls.map((call) => call[2])).toEqual([4, 5]);
      expect(api.saveFormVersionSchema).not.toHaveBeenCalled();
      // What is published is what is on screen, so it is not read again.
      expect(api.getFormVersionSchema).toHaveBeenCalledTimes(reads);
    });

    // Publishing a published version succeeds, whatever it is based on.
    it('shows what is live when the draft was saved and published elsewhere', async () => {
      await openDraft();
      saveElsewhere('theirs');
      mockWorkspaceState.versions = [{ id: 'v2', versionNo: 2, state: 'published' }];
      api.publishSobaFormVersion.mockResolvedValueOnce({ id: 'v2', currentRevisionNo: 5 });

      await userEvent.click(screen.getByTestId('publish-form-button'));

      await waitFor(() => expect(designer()).toHaveTextContent('theirs'));
      expect(screen.getByTestId('page-notice-published-version')).toBeInTheDocument();
    });

    // The cached schema may be older than the saved one, so the server copies that itself.
    it('starts a new version from the saved schema when there are no edits', async () => {
      await openDraft();
      api.createFormVersion.mockResolvedValue({
        value: { id: 'v3', versionNo: 3, state: 'opened', currentRevisionNo: 0 },
        created: true,
      });
      api.getFormVersionSchema.mockResolvedValue({ schema: field('copied'), currentRevisionNo: 0 });

      await pick('create');

      await waitFor(() => expect(designer()).toHaveTextContent('copied'));
      expect(api.createFormVersion).toHaveBeenCalledTimes(1);
      expect(api.createFormVersion.mock.calls[0][1]).toMatchObject({ fromFormVersionId: 'v2' });
      expect(api.createFormVersion.mock.calls[0][1].schema).toBeUndefined();
    });

    // The lost attempt may have made a version, from the schema before the save.
    it('starts a new version afresh when the draft was saved after a failed attempt', async () => {
      api.saveFormVersionSchema.mockResolvedValueOnce({ id: 'v2', currentRevisionNo: 5 });
      api.createFormVersion.mockRejectedValue(new Error('network'));
      await openDraft();

      await pick('create');
      await waitFor(() => expect(api.createFormVersion).toHaveBeenCalledTimes(1));
      await edit('mine');
      await userEvent.click(screen.getByTestId('save-form-button'));
      await waitFor(() => expect(api.saveFormVersionSchema).toHaveBeenCalledTimes(1));
      await pick('create');
      await waitFor(() => expect(api.createFormVersion).toHaveBeenCalledTimes(2));

      const [lost, next] = api.createFormVersion.mock.calls.map((call) => call[1]);
      expect(next.schema).toBeUndefined();
      expect(next.id).not.toBe(lost.id);
    });

    // Its drawers hold unsaved input, which a wait for the schema would close them on.
    it('keeps what is typed in the Settings tab while the schema is read again', async () => {
      session.search = 'tab=settings';
      const mutate = await openWithMutate();
      const name = await screen.findByLabelText(/Form Name/);
      await userEvent.type(name, ' typed');
      const reads = api.getFormVersionSchema.mock.calls.length;
      api.getFormVersionSchema.mockReturnValue(new Promise(() => undefined));

      await act(async () => {
        void mutate(['form-version-schema', 'v2'], undefined);
      });

      expect(api.getFormVersionSchema).toHaveBeenCalledTimes(reads + 1);
      expect(screen.getByLabelText(/Form Name/)).toHaveValue('Test typed');
    });

    it('does not save edits begun with no version onto the first one saved elsewhere', async () => {
      mockWorkspaceState.versions = [];
      const mutate = await openWithMutate();
      await waitFor(() => expect(screen.getByTestId('save-form-button')).toBeEnabled());
      mockWorkspaceState.versions = [{ id: 'v2', versionNo: 1, state: 'draft' }];
      await act(async () => {
        await mutate(['design-form', 'f1']);
      });

      expect(await screen.findByTestId('page-notice-stale-edits')).toBeInTheDocument();
      expect(screen.getByTestId('save-form-button')).toBeDisabled();
      await userEvent.click(screen.getByTestId('page-notice-stale-edits-action'));
      await waitFor(() => expect(designer()).toHaveTextContent('original'));
    });

    // The version the first save makes is current before the edits it saved are cleared.
    it('does not call the first save of a form out of date', async () => {
      mockWorkspaceState.versions = [];
      api.createFormVersion.mockResolvedValue({
        value: { id: 'v2', versionNo: 1, state: 'opened', currentRevisionNo: 4 },
        created: true,
      });
      await openDraft();
      let answerOptions!: () => void;
      api.saveFormVersionSchema.mockImplementationOnce(() => {
        mockWorkspaceState.versions = [{ id: 'v2', versionNo: 1, state: 'draft' }];
        api.lookupFormVersions.mockReturnValueOnce(
          new Promise((resolve) => {
            answerOptions = () => resolve({ items: [], truncated: false, limit: 100 });
          }),
        );
        return Promise.resolve({ id: 'v2', currentRevisionNo: 5 });
      });

      await userEvent.click(screen.getByTestId('save-form-button'));
      await waitFor(() =>
        expect(screen.getAllByText('Current Draft (v1)').length).toBeGreaterThan(0),
      );

      expect(screen.queryByTestId('page-notice-stale-edits')).not.toBeInTheDocument();
      await act(async () => answerOptions());
      await waitFor(() => expect(screen.getByTestId('publish-form-button')).toBeEnabled());
    });

    it('opens the version the form is left with when the draft was deleted while away', async () => {
      const cache: Cache = new Map();
      const view = await openDraft(cache);
      await act(async () => view.rerender(designerPage({ formId: 'f1' }, cache, false)));
      mockWorkspaceState.versions = [{ id: 'v1', versionNo: 1, state: 'published' }];
      api.getFormVersionSchema.mockImplementation((_token: string, id: string) =>
        Promise.resolve(id === 'v2' ? null : { schema: field('from-v1'), currentRevisionNo: 9 }),
      );

      await act(async () => view.rerender(designerPage({ formId: 'f1' }, cache)));

      await waitFor(() => expect(designer()).toHaveTextContent('from-v1'));
      expect(screen.queryByTestId('page-notice-stale-edits')).not.toBeInTheDocument();
    });

    // A designer drawn again starts from the schema it is given and has nothing to undo.
    it('keeps the designer in place through a save and a pick of the current version', async () => {
      api.getSobaFormVersionPage.mockResolvedValue({
        items: [{ id: 'v2', versionNo: 2, state: 'draft', createdAt: '2026-01-01T00:00:00Z' }],
        page: { offset: 0, limit: 10, total: 1 },
      });
      await openDraft();
      await edit('mine');
      await userEvent.click(screen.getByTestId('save-form-button'));
      await waitFor(() => expect(screen.getByTestId('publish-form-button')).toBeEnabled());
      expect(designer()).toHaveTextContent('original');

      await userEvent.click(screen.getByTestId('version-tab'));
      await userEvent.click(await screen.findByTestId('v2-design-link'));

      expect(designer()).toHaveTextContent('original');
    });
  });

  // Publishing changes the state that gates Save, and that state comes from the form. The schema on
  // screen may be older than the saved one, so it must not be sent.
  it('publishes the current version without writing its schema, and reads the form again', async () => {
    mockWorkspaceState.versions = [{ id: 'v1', versionNo: 1, state: 'draft' }];
    api.getFormVersionSchema.mockResolvedValue({
      schema: { components: [] },
      currentRevisionNo: 3,
    });
    await act(async () => {
      await renderForm({ formId: 'f1' });
    });
    await waitFor(() => expect(screen.getByTestId('publish-form-button')).toBeEnabled());
    const formReads = api.getSobaForm.mock.calls.length;

    await userEvent.click(screen.getByTestId('publish-form-button'));
    await waitFor(() => expect(api.publishSobaFormVersion).toHaveBeenCalledWith('token', 'v1', 3));
    await waitFor(() => expect(api.getSobaForm.mock.calls.length).toBeGreaterThan(formReads));
    expect(api.saveFormVersionSchema).not.toHaveBeenCalled();
  });

  // A save that failed leaves the version not ready, and Save works without edits.
  it('asks for a new save when the last one failed, and leaves Save on', async () => {
    mockWorkspaceState.versions = [{ id: 'v1', versionNo: 1, state: 'draft' }];
    api.publishSobaFormVersion.mockRejectedValueOnce(
      new ApiError('Form version is not ready to publish', 400, ApiErrorCodes.form_not_ready),
    );
    await act(async () => {
      await renderForm({ formId: 'f1' });
    });
    await waitFor(() => expect(screen.getByTestId('publish-form-button')).toBeEnabled());

    await userEvent.click(screen.getByTestId('publish-form-button'));

    const notices = () => store.getState().notification.notifications.map((n) => n.text);
    await waitFor(() => expect(notices()).toEqual([en.form.publishNotReady]));
    expect(screen.getByTestId('save-form-button')).toBeEnabled();
  });

  it('reports any other failed publish as a publish error', async () => {
    mockWorkspaceState.versions = [{ id: 'v1', versionNo: 1, state: 'draft' }];
    api.publishSobaFormVersion.mockRejectedValueOnce(new ApiError('Request failed (500)', 500));
    await act(async () => {
      await renderForm({ formId: 'f1' });
    });
    await waitFor(() => expect(screen.getByTestId('publish-form-button')).toBeEnabled());

    await userEvent.click(screen.getByTestId('publish-form-button'));

    const notices = () => store.getState().notification.notifications.map((n) => n.text);
    await waitFor(() => expect(notices()).toEqual([en.form.publishError]));
  });

  // The default form it starts from is an unsaved edit, so there is always something to save first.
  it('keeps publish off for a form with no saved version', async () => {
    mockWorkspaceState.versions = [];
    await act(async () => {
      await renderForm({ formId: 'f1' });
    });
    await waitFor(() => expect(screen.getByTestId('save-form-button')).toBeEnabled());

    expect(screen.getByTestId('publish-form-button')).toBeDisabled();
  });

  describe('publish permission', () => {
    const withPermissions = (permissions: string[]) =>
      api.getSobaForm.mockImplementation(() =>
        Promise.resolve({
          id: 'f1',
          name: 'Test',
          description: '',
          permissions,
          currentVersion: newestFirst(mockWorkspaceState.versions)[0] ?? null,
        }),
      );

    it('hides Publish from a designer who cannot update the form, and keeps Save', async () => {
      mockWorkspaceState.versions = [{ id: 'v1', versionNo: 1, state: 'draft' }];
      withPermissions(['design_update']);
      await act(async () => {
        await renderForm({ formId: 'f1' });
      });

      expect(await screen.findByTestId('save-form-button')).toBeInTheDocument();
      expect(screen.queryByTestId('publish-form-button')).not.toBeInTheDocument();
    });

    it('shows Publish to someone who can update the form', async () => {
      mockWorkspaceState.versions = [{ id: 'v1', versionNo: 1, state: 'draft' }];
      withPermissions(['design_update', 'form_update']);
      await act(async () => {
        await renderForm({ formId: 'f1' });
      });

      expect(await screen.findByTestId('publish-form-button')).toBeInTheDocument();
    });
  });

  // An unpublished version cannot be saved over; the server refuses it.
  it('turns Save and Publish off and says so when the current version is unpublished', async () => {
    mockWorkspaceState.versions = [{ id: 'v1', versionNo: 1, state: 'archived' }];
    await act(async () => {
      await renderForm({ formId: 'f1' });
    });

    const notice = await screen.findByTestId('page-notice-unpublished-version');
    expect(notice).toHaveTextContent(en.form.unpublishedVersion);
    expect(notice).toHaveTextContent(en.form.unpublishedVersionCannotBeModified);
    expect(screen.getByTestId('save-form-button')).toBeDisabled();
    expect(screen.getByTestId('publish-form-button')).toBeDisabled();
    expect(screen.queryByTestId('page-notice-published-version')).not.toBeInTheDocument();
  });

  // Switching versions changes which schema is read, and the read-only notice explains why save is
  // off. Selecting the current draft again returns to it.
  it('reads the selected version schema when switching to history', async () => {
    mockWorkspaceState.versions = [
      { id: 'v1', versionNo: 1, state: 'published' },
      { id: 'v2', versionNo: 2, state: 'draft' },
    ];
    await act(async () => {
      await renderForm({ formId: 'f1' });
    });

    const { getFormVersionSchema } = await import('@/src/shared/api/sobaApi');
    await waitFor(() => expect(getFormVersionSchema).toHaveBeenCalledWith('token', 'v2'));

    const picker = (await screen.findByTestId('form-version-select')).querySelector(
      'select',
    ) as HTMLSelectElement;
    await userEvent.selectOptions(picker, 'v1');

    await waitFor(() => expect(getFormVersionSchema).toHaveBeenCalledWith('token', 'v1'));
    expect(await screen.findByTestId('page-notice-history-view')).toBeInTheDocument();
  });

  // The builder is fed its model once at mount. Returning to a version already in the cache
  // produces no loading frame, so the previous version stays on screen unless it is remounted.
  it('shows the right schema when switching back to a cached version', async () => {
    mockWorkspaceState.versions = [
      { id: 'v1', versionNo: 1, state: 'published' },
      { id: 'v2', versionNo: 2, state: 'draft' },
    ];
    mockWorkspaceState.schemas = {
      v1: { components: [{ key: 'from-v1' }] },
      v2: { components: [{ key: 'from-v2' }] },
    };
    await act(async () => {
      await renderForm({ formId: 'f1' });
    });

    const picker = (await screen.findByTestId('form-version-select')).querySelector(
      'select',
    ) as HTMLSelectElement;
    await waitFor(() => expect(screen.getByTestId('form-designer')).toHaveTextContent('from-v2'));

    await userEvent.selectOptions(picker, 'v1');
    await waitFor(() => expect(screen.getByTestId('form-designer')).toHaveTextContent('from-v1'));

    const picker2 = screen
      .getByTestId('form-version-select')
      .querySelector('select') as HTMLSelectElement;
    fireEvent.change(picker2, { target: { value: 'current' } });
    await waitFor(() => expect(screen.getByTestId('form-designer')).toHaveTextContent('from-v2'));
  });

  describe('unsaved edits', () => {
    const editAndPick = async (versionId: string) => {
      mockWorkspaceState.versions = [
        { id: 'v1', versionNo: 1, state: 'published' },
        { id: 'v2', versionNo: 2, state: 'draft' },
      ];
      mockWorkspaceState.schemas = {
        v1: { components: [{ key: 'from-v1' }] },
        v2: { components: [{ key: 'from-v2' }] },
      };
      await act(async () => {
        await renderForm({ formId: 'f1' });
      });
      await waitFor(() => expect(screen.getByTestId('form-designer')).toHaveTextContent('from-v2'));
      await act(async () => {
        builder.onUpdateModel?.({ components: [{ key: 'edited' }] } as never);
      });
      const picker = screen
        .getByTestId('form-version-select')
        .querySelector('select') as HTMLSelectElement;
      await userEvent.selectOptions(picker, versionId);
    };

    it('asks before opening another version over them, and stays when told to', async () => {
      await editAndPick('v1');

      expect(await screen.findByTestId('pending-unsaved-message')).toBeInTheDocument();

      await userEvent.click(screen.getByTestId('pending-unsaved-stay'));

      await waitFor(() =>
        expect(screen.queryByTestId('pending-unsaved-message')).not.toBeInTheDocument(),
      );
      // Still on the draft the edits were made on, with Save still offered for them.
      expect(screen.getByTestId('form-designer')).toHaveTextContent('from-v2');
      expect(screen.queryByTestId('page-notice-history-view')).not.toBeInTheDocument();
      expect(screen.getByTestId('save-form-button')).toBeEnabled();
    });

    it('opens the other version once they are discarded', async () => {
      await editAndPick('v1');

      await userEvent.click(await screen.findByTestId('pending-unsaved-discard'));

      await waitFor(() => expect(screen.getByTestId('form-designer')).toHaveTextContent('from-v1'));
      expect(api.saveFormVersionSchema).not.toHaveBeenCalled();
    });

    it('saves them, then opens the other version', async () => {
      await editAndPick('v1');

      await userEvent.click(await screen.findByTestId('pending-unsaved-save'));

      await waitFor(() => expect(api.saveFormVersionSchema).toHaveBeenCalledTimes(1));
      expect(api.saveFormVersionSchema.mock.calls[0].slice(1, 3)).toEqual([
        'v2',
        { components: [{ key: 'edited' }] },
      ]);
      await waitFor(() => expect(screen.getByTestId('form-designer')).toHaveTextContent('from-v1'));
    });

    // Saving now would write the form from before the undo and then drop the undo.
    it('disables saving them while a designer undo is still loading', async () => {
      await editAndPick('v1');
      const history = {
        canUndo: true,
        canRedo: false,
        isLoading: true,
        undo: vi.fn(),
        redo: vi.fn(),
      };
      act(() => builder.onHistoryChange?.(history));

      expect(await screen.findByTestId('pending-unsaved-save')).toBeDisabled();

      act(() => builder.onHistoryChange?.({ ...history, isLoading: false }));
      expect(screen.getByTestId('pending-unsaved-save')).toBeEnabled();
    });

    // A failed save leaves the edits as the only copy, so nothing that would drop them goes ahead.
    it('stays when the save fails', async () => {
      api.saveFormVersionSchema.mockRejectedValue(new Error('boom'));
      await editAndPick('v1');

      await userEvent.click(await screen.findByTestId('pending-unsaved-save'));

      await waitFor(() =>
        expect(screen.queryByTestId('pending-unsaved-message')).not.toBeInTheDocument(),
      );
      expect(screen.getByTestId('form-designer')).toHaveTextContent('from-v2');
      expect(screen.queryByTestId('page-notice-history-view')).not.toBeInTheDocument();
      expect(screen.getByTestId('save-form-button')).toBeEnabled();
    });

    // The new version takes the edits with it.
    it('does not ask before a new version', async () => {
      await editAndPick('create');

      await waitFor(() => expect(api.createFormVersion).toHaveBeenCalled());
      expect(screen.queryByTestId('pending-unsaved-message')).not.toBeInTheDocument();
    });

    // New version moves the edits into a version nobody has saved and clears them, so that version
    // is what there is to lose.
    const pickerSelect = () =>
      screen.getByTestId('form-version-select').querySelector('select') as HTMLSelectElement;
    const openNewVersion = async () => {
      await editAndPick('create');
      await waitFor(() => expect(api.createFormVersion).toHaveBeenCalledTimes(1));
      await waitFor(() =>
        expect(screen.getAllByText('Current Draft (v3)').length).toBeGreaterThan(0),
      );
    };

    it('asks before opening another version over a new version nobody has saved', async () => {
      await openNewVersion();

      await userEvent.selectOptions(pickerSelect(), 'v1');

      expect(await screen.findByTestId('pending-unsaved-message')).toBeInTheDocument();
      await userEvent.click(screen.getByTestId('pending-unsaved-stay'));
      await waitFor(() =>
        expect(screen.queryByTestId('pending-unsaved-message')).not.toBeInTheDocument(),
      );
      expect(screen.queryByTestId('page-notice-history-view')).not.toBeInTheDocument();
    });

    // Discard drops the new version too, so nothing unsaved is left to ask about or leave behind.
    it('drops a new version nobody has saved when it is discarded', async () => {
      await openNewVersion();
      await userEvent.selectOptions(pickerSelect(), 'v1');

      await userEvent.click(await screen.findByTestId('pending-unsaved-discard'));

      expect(await screen.findByTestId('page-notice-history-view')).toBeInTheDocument();
      await userEvent.selectOptions(pickerSelect(), 'create');
      await waitFor(() => expect(api.createFormVersion).toHaveBeenCalledTimes(2));
      expect(screen.queryByTestId('pending-unsaved-message')).not.toBeInTheDocument();
    });

    it('returns to the saved current version once a new version is discarded', async () => {
      await openNewVersion();
      await userEvent.selectOptions(pickerSelect(), 'v1');
      await userEvent.click(await screen.findByTestId('pending-unsaved-discard'));
      expect(await screen.findByTestId('page-notice-history-view')).toBeInTheDocument();

      fireEvent.change(pickerSelect(), { target: { value: 'current' } });

      await waitFor(() => expect(screen.getByTestId('form-designer')).toHaveTextContent('from-v2'));
      expect(screen.getAllByText('Current Draft (v2)').length).toBeGreaterThan(0);
      expect(screen.queryByTestId('pending-unsaved-message')).not.toBeInTheDocument();
    });

    it('opens a draft picked over a discarded new version as the current one', async () => {
      await openNewVersion();
      await userEvent.selectOptions(pickerSelect(), 'v2');

      await userEvent.click(await screen.findByTestId('pending-unsaved-discard'));

      await waitFor(() => expect(screen.getByTestId('form-designer')).toHaveTextContent('from-v2'));
      expect(screen.queryByTestId('page-notice-history-view')).not.toBeInTheDocument();
      expect(screen.getByTestId('save-form-button')).toBeEnabled();
    });
  });

  // Saving drops the edit overlay. Without writing the saved body into the cache, the next write
  // posts the schema as it was before the edits.
  it('posts the saved schema, not the pre-save one, on a second save', async () => {
    mockWorkspaceState.versions = [{ id: 'v1', versionNo: 1, state: 'draft' }];
    mockWorkspaceState.schemas = { v1: { components: [{ key: 'original' }] } };
    await act(async () => {
      await renderForm({ formId: 'f1' });
    });
    await waitFor(() => expect(screen.getByTestId('form-designer')).toHaveTextContent('original'));

    await act(async () => {
      builder.onUpdateModel?.({ components: [{ key: 'edited' }] } as never);
    });
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.saveFormVersionSchema).toHaveBeenCalledTimes(1));

    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.saveFormVersionSchema).toHaveBeenCalledTimes(2));
    expect(api.saveFormVersionSchema.mock.calls[1][2]).toEqual({
      components: [{ key: 'edited' }],
    });
  });

  it('creates a new version from the edits, in one request', async () => {
    mockWorkspaceState.versions = [{ id: 'v1', versionNo: 1, state: 'draft' }];
    mockWorkspaceState.schemas = { v1: { components: [{ key: 'original' }] } };
    await act(async () => {
      await renderForm({ formId: 'f1' });
    });
    await waitFor(() => expect(screen.getByTestId('form-designer')).toHaveTextContent('original'));

    await act(async () => {
      builder.onUpdateModel?.({ components: [{ key: 'edited' }] } as never);
    });

    const picker = screen
      .getByTestId('form-version-select')
      .querySelector('select') as HTMLSelectElement;
    await userEvent.selectOptions(picker, 'create');
    await waitFor(() => expect(api.createFormVersion).toHaveBeenCalled());
    // Nothing is saved to the new version afterwards.
    expect(api.createFormVersion).toHaveBeenCalledWith(expect.any(String), {
      id: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      ),
      formId: 'f1',
      fromFormVersionId: 'v1',
      schema: { components: [{ key: 'edited' }] },
    });
    await waitFor(() =>
      expect(screen.getAllByText('Current Draft (v3)').length).toBeGreaterThan(0),
    );
    expect(api.saveFormVersionSchema).not.toHaveBeenCalled();
  });

  it('disables New Version while a designer undo is still loading', async () => {
    mockWorkspaceState.versions = [{ id: 'v1', versionNo: 1, state: 'draft' }];
    mockWorkspaceState.schemas = { v1: { components: [{ key: 'original' }] } };
    await act(async () => {
      await renderForm({ formId: 'f1' });
    });
    await waitFor(() => expect(screen.getByTestId('form-designer')).toHaveTextContent('original'));
    const history = {
      canUndo: true,
      canRedo: false,
      isLoading: true,
      undo: vi.fn(),
      redo: vi.fn(),
    };
    act(() => builder.onHistoryChange?.(history));

    const newVersion = () => screen.getByRole('option', { name: 'New Version' });
    expect(newVersion()).toBeDisabled();

    act(() => builder.onHistoryChange?.({ ...history, isLoading: false }));
    expect(newVersion()).toBeEnabled();
  });

  // Once the form is read again the new version is current, so the next save goes to it and not to
  // the version it was created from.
  it('saves to the new version after creating it', async () => {
    mockWorkspaceState.versions = [{ id: 'v1', versionNo: 1, state: 'draft' }];
    mockWorkspaceState.schemas = { v1: { components: [{ key: 'original' }] } };
    api.createFormVersion.mockImplementation(() => {
      const created = { id: 'v-new', versionNo: 2, state: 'draft' };
      mockWorkspaceState.versions = [...mockWorkspaceState.versions, created];
      return Promise.resolve({ value: created, created: true });
    });
    await act(async () => {
      await renderForm({ formId: 'f1' });
    });
    await waitFor(() => expect(screen.getByTestId('form-designer')).toHaveTextContent('original'));

    const picker = screen
      .getByTestId('form-version-select')
      .querySelector('select') as HTMLSelectElement;
    await userEvent.selectOptions(picker, 'create');
    await waitFor(() =>
      expect(screen.getAllByText('Current Draft (v2)').length).toBeGreaterThan(0),
    );
    // The create carries the schema itself, so the save is the first schema write.
    expect(api.saveFormVersionSchema).not.toHaveBeenCalled();

    await userEvent.click(screen.getByTestId('save-form-button'));
    await waitFor(() => expect(api.saveFormVersionSchema).toHaveBeenCalledTimes(1));
    expect(api.saveFormVersionSchema.mock.calls[0][1]).toBe('v-new');
  });

  // A change to the native select fires input and then change in one task, before React re-renders.
  it('creates one version when one pick reports the selection twice', async () => {
    mockWorkspaceState.versions = [{ id: 'v1', versionNo: 1, state: 'draft' }];
    await act(async () => {
      await renderForm({ formId: 'f1' });
    });
    await waitFor(() => expect(screen.getByTestId('form-designer')).toBeInTheDocument());

    const picker = screen
      .getByTestId('form-version-select')
      .querySelector('select') as HTMLSelectElement;
    act(() => {
      picker.value = 'create';
      picker.dispatchEvent(new Event('input', { bubbles: true }));
      picker.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await waitFor(() => expect(api.createFormVersion).toHaveBeenCalled());
    expect(api.createFormVersion).toHaveBeenCalledTimes(1);
  });

  // A new version's 409 is the backend's reason, not a form that changed since it was opened.
  it("reports a refused new version's own reason", async () => {
    mockWorkspaceState.versions = [{ id: 'v1', versionNo: 1, state: 'draft' }];
    api.createFormVersion.mockRejectedValue(new ApiError('The version to copy has no schema', 409));
    await act(async () => {
      await renderForm({ formId: 'f1' });
    });
    await waitFor(() => expect(screen.getByTestId('form-designer')).toBeInTheDocument());

    const picker = screen
      .getByTestId('form-version-select')
      .querySelector('select') as HTMLSelectElement;
    await userEvent.selectOptions(picker, 'create');

    const notices = () => store.getState().notification.notifications.map((n) => n.text);
    await waitFor(() => expect(notices()).toContain('The version to copy has no schema'));
    expect(screen.queryByTestId('page-notice-stale-edits')).not.toBeInTheDocument();
  });

  // The builder draws no Submit of its own, so Save writes the button the designer shows.
  it('starts a version with no saved schema from a Submit button, and saves it', async () => {
    mockWorkspaceState.versions = [{ id: 'v1', versionNo: 1, state: 'draft' }];
    api.getFormVersionSchema.mockResolvedValue(null);
    await act(async () => {
      await renderForm({ formId: 'f1' });
    });
    await waitFor(() => expect(screen.getByTestId('form-designer')).toBeInTheDocument());

    await userEvent.click(screen.getByTestId('save-form-button'));

    await waitFor(() => expect(api.saveFormVersionSchema).toHaveBeenCalledTimes(1));
    expect(api.saveFormVersionSchema.mock.calls[0][1]).toBe('v1');
    expect(api.saveFormVersionSchema.mock.calls[0][2]).toEqual({
      components: [expect.objectContaining({ type: 'button', key: 'submit', action: 'submit' })],
    });
  });

  // A new form's first version is not current until it is saved, so leaving before then leaves the
  // form with none. The first save makes one and saves to it.
  it('makes a version on the first save of a form with no saved version', async () => {
    mockWorkspaceState.versions = [];
    api.createFormVersion.mockResolvedValue({
      value: { id: 'v-first', versionNo: 1, state: 'opened', currentRevisionNo: 3 },
      created: true,
    });
    await act(async () => {
      await renderForm({ formId: 'f1' });
    });
    await waitFor(() => expect(screen.getByTestId('save-form-button')).toBeEnabled());

    await userEvent.click(screen.getByTestId('save-form-button'));

    await waitFor(() => expect(api.saveFormVersionSchema).toHaveBeenCalledTimes(1));
    expect(api.createFormVersion).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ formId: 'f1', fromFormVersionId: undefined }),
    );
    expect(api.saveFormVersionSchema.mock.calls[0][1]).toBe('v-first');
    expect(api.saveFormVersionSchema.mock.calls[0][3]).toBe(3);
  });

  // The form and its options leave out a version nobody has saved, so only the page that made it
  // can show it, as the current one.
  it('edits a new version the form does not list yet as the current one, and saves to it', async () => {
    mockWorkspaceState.versions = [{ id: 'v1', versionNo: 1, state: 'published' }];
    // The server starts the new version from a copy of the published one's schema.
    mockWorkspaceState.schemas = {
      v1: { components: [{ key: 'original' }] },
      'v-new': { components: [{ key: 'original' }] },
    };
    api.createFormVersion.mockResolvedValue({
      value: { id: 'v-new', versionNo: 2, state: 'opened' },
      created: true,
    });
    await act(async () => {
      await renderForm({ formId: 'f1' });
    });
    await waitFor(() => expect(screen.getByTestId('form-designer')).toHaveTextContent('original'));

    const picker = screen
      .getByTestId('form-version-select')
      .querySelector('select') as HTMLSelectElement;
    await userEvent.selectOptions(picker, 'create');

    await waitFor(() =>
      expect(screen.getAllByText('Current Draft (v2)').length).toBeGreaterThan(0),
    );
    // The published version is no longer current, so it is offered as history.
    expect(screen.getAllByText('v1 (published)').length).toBeGreaterThan(0);
    expect(screen.getByTestId('form-designer')).toHaveTextContent('original');

    await act(async () => {
      builder.onUpdateModel?.({ components: [{ key: 'edited' }] } as never);
    });
    await userEvent.click(screen.getByTestId('save-form-button'));
    await waitFor(() => expect(api.saveFormVersionSchema).toHaveBeenCalledTimes(1));
    expect(api.saveFormVersionSchema.mock.calls[0][1]).toBe('v-new');
  });

  // The schema key is null until the form arrives, so a loading flag covering only the schema read
  // reports ready before there is anything to draw.
  it('waits for the draft to assemble before drawing the designer', async () => {
    mockWorkspaceState.versions = [{ id: 'v1', versionNo: 1, state: 'draft' }];
    await act(async () => {
      await renderForm({ formId: 'f1' });
    });

    await waitFor(() => expect(screen.getByTestId('form-designer')).toBeInTheDocument());
  });

  // These reads do not revalidate on their own, so a failed load that still reports loading leaves
  // the designer on a spinner with every tab and action disabled, for the life of the page.
  it('reports a failed load instead of spinning', async () => {
    api.getSobaForm.mockRejectedValue(new Error('boom'));
    await act(async () => {
      await renderForm({ formId: 'f1' });
    });

    expect(await screen.findByTestId('page-notice-load-error')).toHaveTextContent(
      'Failed to load form.',
    );
    expect(screen.queryByTestId('loading-indicator')).not.toBeInTheDocument();
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
  });

  // The form loaded but its draft did not. An empty builder there reads as an empty form.
  it('shows the load error in place of the builder when the schema read fails', async () => {
    mockWorkspaceState.versions = [{ id: 'v1', versionNo: 1, state: 'draft' }];
    api.getFormVersionSchema.mockRejectedValue(new Error('boom'));
    await act(async () => {
      await renderForm({ formId: 'f1' });
    });

    expect(await screen.findByTestId('designer-load-error')).toHaveTextContent(
      'Failed to load form.',
    );
    expect(screen.queryByTestId('form-designer')).not.toBeInTheDocument();
  });

  // Nothing is read without a token, so no tab can be picked from the form's permissions.
  it('tells a signed-out user so instead of spinning', async () => {
    session.authenticated = false;
    await act(async () => {
      await renderForm({ formId: 'f1' });
    });

    expect(await screen.findByText('Not authed')).toBeInTheDocument();
    expect(screen.queryByTestId('loading-indicator')).not.toBeInTheDocument();
    expect(api.getSobaForm).not.toHaveBeenCalled();
  });

  describe('Tab Permissions', () => {
    const allTabs = [
      'designer-tab',
      'version-tab',
      'settings-tab',
      'jobs-tab',
      'submission-tab',
      'permissions-tab',
      'share-tab',
    ];

    const withPermissions = (permissions: string[]) =>
      api.getSobaForm.mockImplementation(() =>
        Promise.resolve({
          id: 'f1',
          name: 'Test',
          description: '',
          permissions,
          currentVersion: newestFirst(mockWorkspaceState.versions)[0] ?? null,
        }),
      );

    // The forms list and the submission view link to a tab by name.
    it('opens the tab named in the URL', async () => {
      session.search = 'tab=submissions';
      await act(async () => {
        await renderForm({ formId: 'f1' });
      });

      expect(await screen.findByTestId('submission-tab')).toHaveAttribute('aria-selected', 'true');
    });

    it('opens the first visible tab when the URL names one the user cannot see', async () => {
      session.search = 'tab=submissions';
      withPermissions(['design_update']);
      await act(async () => {
        await renderForm({ formId: 'f1' });
      });

      expect(await screen.findByTestId('designer-tab')).toHaveAttribute('aria-selected', 'true');
      expect(screen.queryByTestId('submission-tab')).not.toBeInTheDocument();
    });

    it.each([
      ['design_update', ['designer-tab', 'version-tab', 'share-tab']],
      ['form_update', ['settings-tab', 'jobs-tab', 'share-tab']],
      // team_update opens Permissions, which form administrators reach through the wildcard.
      ['team_update', ['permissions-tab', 'share-tab']],
      ['submission_read', ['submission-tab', 'share-tab']],
      ['*', allTabs],
    ])('shows expected tabs when user has %s permission', async (permission, expectedTabs) => {
      withPermissions([permission]);
      await act(async () => {
        await renderForm({ formId: 'f1' });
      });

      for (const tab of allTabs) {
        if (expectedTabs.includes(tab)) {
          expect(screen.getByTestId(tab)).toBeInTheDocument();
        } else {
          expect(screen.queryByTestId(tab)).not.toBeInTheDocument();
        }
      }
    });

    describe('After Submission', () => {
      const inWorkspace = (permissions: string[], available: boolean) => {
        availability.check.mockResolvedValue(available);
        api.getSobaForm.mockImplementation(() =>
          Promise.resolve({
            id: 'f1',
            name: 'Test',
            description: '',
            workspaceId: 'ws1',
            permissions,
            currentVersion: newestFirst(mockWorkspaceState.versions)[0] ?? null,
          }),
        );
      };
      const tabOrder = () =>
        screen.getAllByRole('tab').map((tab) => tab.getAttribute('data-testid'));

      it('shows the tab right after Settings where post-submission is available for the form', async () => {
        inWorkspace(['*'], true);
        await act(async () => {
          await renderForm({ formId: 'f1' });
        });

        await screen.findByTestId('post-submission-tab');
        const order = tabOrder();
        expect(order.indexOf('post-submission-tab')).toBe(order.indexOf('settings-tab') + 1);
        // A grant to the form's workspace counts, so the check names both.
        expect(availability.check).toHaveBeenCalledWith('post-submission', {
          workspaceId: 'ws1',
          formId: 'f1',
        });
      });

      it('hides the tab while the check runs and once it answers no', async () => {
        inWorkspace(['*'], false);
        let answer: (available: boolean) => void = () => undefined;
        availability.check.mockReturnValue(
          new Promise<boolean>((resolve) => {
            answer = resolve;
          }),
        );
        await act(async () => {
          await renderForm({ formId: 'f1' });
        });

        await waitFor(() => expect(availability.check).toHaveBeenCalled());
        expect(screen.getByTestId('settings-tab')).toBeInTheDocument();
        expect(screen.queryByTestId('post-submission-tab')).not.toBeInTheDocument();

        await act(async () => answer(false));
        expect(screen.getByTestId('settings-tab')).toBeInTheDocument();
        expect(screen.queryByTestId('post-submission-tab')).not.toBeInTheDocument();
      });

      it('hides the tab, and asks nothing, without the Settings permission', async () => {
        inWorkspace(['design_update'], true);
        await act(async () => {
          await renderForm({ formId: 'f1' });
        });

        expect(await screen.findByTestId('designer-tab')).toBeInTheDocument();
        expect(screen.queryByTestId('post-submission-tab')).not.toBeInTheDocument();
        expect(availability.check).not.toHaveBeenCalled();
      });

      it('opens the tab a link names once the check answers, without opening the builder first', async () => {
        session.search = 'tab=post-submission';
        inWorkspace(['*'], true);
        await act(async () => {
          await renderForm({ formId: 'f1' });
        });

        expect(await screen.findByTestId('post-submission-tab')).toHaveAttribute(
          'aria-selected',
          'true',
        );
        expect(screen.getByTestId('post-submission-content')).toBeInTheDocument();
        expect(screen.queryByTestId('form-designer')).not.toBeInTheDocument();
      });

      it('opens the first visible tab when a link names the tab and it is not available', async () => {
        session.search = 'tab=post-submission';
        inWorkspace(['*'], false);
        await act(async () => {
          await renderForm({ formId: 'f1' });
        });

        expect(await screen.findByTestId('designer-tab')).toHaveAttribute('aria-selected', 'true');
        expect(screen.queryByTestId('post-submission-tab')).not.toBeInTheDocument();
      });

      // The tab holds two parts, the actions and the Confirmation Screen card; either one shows it,
      // and the tab is given which.
      const CARD_CODES = ['confirmation-screen', 'notifications'];
      it.each([
        ['only the actions', ['post-submission'], 'true', 'false'],
        ['only the Confirmation Screen', CARD_CODES, 'false', 'true'],
      ])('shows the tab where %s are available', async (_label, availableCodes, actions, card) => {
        session.search = 'tab=post-submission';
        inWorkspace(['*'], false);

        availability.check.mockImplementation((code: string) =>
          Promise.resolve(availableCodes.includes(code)),
        );

        await act(async () => {
          await renderForm({ formId: 'f1' });
        });

        const content = await screen.findByTestId('post-submission-content');

        expect(content).toHaveAttribute('data-actions', actions);
        expect(content).toHaveAttribute('data-confirmation', card);

        expect(availability.check).toHaveBeenCalledWith('confirmation-screen', {
          workspaceId: 'ws1',
          formId: 'f1',
        });

        expect(availability.check).toHaveBeenCalledWith('notifications', {
          workspaceId: 'ws1',
          formId: 'f1',
        });

        expect(new Set(availability.check.mock.calls.map(([code]) => code))).toEqual(
          new Set(['post-submission', 'confirmation-screen', 'notifications']),
        );
      });

      it('shows the tab once one part answers yes, while the other still runs', async () => {
        inWorkspace(['*'], false);
        availability.check.mockImplementation((code: string) =>
          code === 'post-submission'
            ? new Promise<boolean>(() => undefined)
            : Promise.resolve(true),
        );
        await act(async () => {
          await renderForm({ formId: 'f1' });
        });

        expect(await screen.findByTestId('post-submission-tab')).toBeInTheDocument();
      });

      it('keeps the tab hidden while one part answers no and the other still runs', async () => {
        inWorkspace(['*'], false);
        availability.check.mockImplementation((code: string) =>
          code === 'post-submission'
            ? Promise.resolve(false)
            : new Promise<boolean>(() => undefined),
        );
        await act(async () => {
          await renderForm({ formId: 'f1' });
        });

        await waitFor(() =>
          expect(availability.check).toHaveBeenCalledWith('post-submission', {
            workspaceId: 'ws1',
            formId: 'f1',
          }),
        );
        expect(screen.getByTestId('settings-tab')).toBeInTheDocument();
        expect(screen.queryByTestId('post-submission-tab')).not.toBeInTheDocument();
      });
    });

    describe('Jobs', () => {
      it('sits last before Share', async () => {
        await act(async () => {
          await renderForm({ formId: 'f1' });
        });

        await screen.findByTestId('jobs-tab');
        const order = screen.getAllByRole('tab').map((tab) => tab.getAttribute('data-testid'));
        expect(order.slice(-4)).toEqual([
          'submission-tab',
          'permissions-tab',
          'jobs-tab',
          'share-tab',
        ]);
      });

      it('opens the tab a link names, which a job page links back to', async () => {
        session.search = 'tab=jobs';
        await act(async () => {
          await renderForm({ formId: 'f1' });
        });

        expect(await screen.findByTestId('jobs-tab')).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByTestId('jobs-content')).toBeInTheDocument();
        expect(screen.queryByTestId('form-designer')).not.toBeInTheDocument();
      });

      it('stays open when the form schema cannot be read, as jobs do not depend on it', async () => {
        mockWorkspaceState.versions = [{ id: 'v1', versionNo: 1, state: 'draft' }];
        api.getFormVersionSchema.mockRejectedValue(new Error('boom'));
        await act(async () => {
          await renderForm({ formId: 'f1' });
        });

        await screen.findByTestId('designer-load-error');
        expect(screen.getByTestId('jobs-tab')).not.toHaveAttribute('aria-disabled', 'true');
        expect(screen.getByTestId('settings-tab')).toHaveAttribute('aria-disabled', 'true');
      });
    });

    // Back from a page a tab opened, such as a job's, returns to that tab.
    it('writes the chosen tab into the URL under the base path, keeping the lists params', async () => {
      vi.stubEnv('NEXT_PUBLIC_BASE_PATH', '/chefs');
      session.path = '/en/build/f1';
      window.history.replaceState(null, '', '/chefs/en/build/f1?formSubmissions.page=2');
      const replaceState = vi.spyOn(window.history, 'replaceState');
      await act(async () => {
        await renderForm({ formId: 'f1' });
      });

      await userEvent.click(await screen.findByTestId('jobs-tab'));

      expect(replaceState).toHaveBeenLastCalledWith(
        null,
        '',
        '/chefs/en/build/f1?formSubmissions.page=2&tab=jobs',
      );
      replaceState.mockRestore();
      vi.unstubAllEnvs();
      window.history.replaceState(null, '', '/');
    });
  });
});
