import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { act } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { Provider } from 'react-redux';
import { SWRConfig, useSWRConfig } from 'swr';

vi.mock('@/app/[lang]/Providers', () => ({
  useDictionary: () => ({
    locale: 'en',
    general: {
      loading: 'Loading...',
      sessionExpired: 'Your session has ended.',
      noAccess: 'You do not have access to this.',
      version: 'Version',
      labelSeparator: ': ',
    },
    form: { nameLabel: 'Form', templates: { print: { button: 'Print' } } },
    // The email receipt's modal names its button group.
    modal: { dialogActions: 'Dialog actions' },
    submission: {
      success: {
        message: 'Submitted successfully.',
        keepConfirmation: 'Keep this ID.',
        notSubmitted: 'Not submitted yet.',
      },
      confirmationId: 'Confirmation ID',
      notFound: 'Submission not found.',
      loadError: 'Could not load this submission.',
      noContent: 'No submitted answers to display.',
      submittedLabel: 'Submitted',
      emailReceipt: { button: 'Email Receipt of Submission' },
    },
    mySubmissions: {
      viewAll: 'View my submissions',
      continue: 'Continue',
      reviewStatuses: { completed: 'Completed', revisionRequested: 'Revision requested' },
    },
  }),
}));

const push = vi.fn();
let currentSubmissionId = 'sub-1';
vi.mock('next/navigation', () => ({
  useParams: () => ({ submissionId: currentSubmissionId }),
  usePathname: () => '/en/submission/sub-1/success',
  useRouter: () => ({ push }),
}));

vi.mock('@/src/features/formio-v5/ui/ReadOnlyFormView', () => ({
  ReadOnlyFormView: vi.fn(() => <div data-testid="submission-view-form">rendered</div>),
}));

const getSubmitSubmission = vi.fn();
const getSubmitSubmissionSchema = vi.fn();
const getSubmitSubmissionData = vi.fn();
vi.mock('@/src/shared/api/sobaApi', () => ({
  getSubmitSubmission: (...args: unknown[]) => getSubmitSubmission(...args),
  getSubmitSubmissionSchema: (...args: unknown[]) => getSubmitSubmissionSchema(...args),
  getSubmitSubmissionData: (...args: unknown[]) => getSubmitSubmissionData(...args),
}));

// Keycloak is the external boundary when signing in and out; the slice and store stay real.
const kc = vi.hoisted(() => ({
  token: undefined as string | undefined,
  authenticated: false,
  idTokenParsed: undefined,
  init: vi.fn(),
  login: vi.fn(),
  logout: vi.fn(),
  updateToken: vi.fn(),
}));
// A function expression, not an arrow: the slice calls `new Keycloak(...)`.
vi.mock('keycloak-js', () => ({
  default: vi.fn(function () {
    return kc;
  }),
}));
vi.mock('@/src/shared/config/runtimeConfig', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/src/shared/config/runtimeConfig')>()),
  loadFrontendRuntimeConfig: vi.fn().mockResolvedValue({
    auth: { keycloak: { url: 'http://kc.test', realm: 'r', clientId: 'c' } },
  }),
}));
vi.mock('@/src/features/formio-v5/disableFormioBrowserAuth', () => ({
  disableFormioBrowserAuth: vi.fn(),
}));

import makeStore from '@/lib/store';
import {
  clear,
  initKeycloak,
  logout,
  setAuthenticated,
  setToken,
} from '@/lib/slices/keycloakSlice';
import { ApiError } from '@/src/shared/api/sobaHelpers';
import { SubmissionView } from '@/src/features/submit-mode/ui/SubmissionView';
import { ReadOnlyFormView } from '@/src/features/formio-v5/ui/ReadOnlyFormView';
import {
  clearSubmissionToken,
  storeSubmissionToken,
} from '@/src/features/confirmation-screen/tokenStorage';

let store: ReturnType<typeof makeStore>;

function viewTree() {
  return (
    <Provider store={store}>
      <SWRConfig
        value={{ provider: () => new Map(), dedupingInterval: 0, shouldRetryOnError: false }}
      >
        <SubmissionView />
      </SWRConfig>
    </Provider>
  );
}

async function renderView(success = false) {
  if (success) {
    storeSubmissionToken('sub-1', {
      token: 'confirmation-token',
      expiresAt: '2099-01-01T00:00:00Z',
    });
  }
  let view: ReturnType<typeof render> | undefined;
  await act(async () => {
    view = render(
      <Provider store={store}>
        <SWRConfig
          value={{ provider: () => new Map(), dedupingInterval: 0, shouldRetryOnError: false }}
        >
          <SubmissionView success={success} />
        </SWRConfig>
      </Provider>,
    );
  });
  return view!;
}

describe('SubmissionView', () => {
  // Keycloak itself runs only when signing in and out; elsewhere the init lifecycle is driven
  // directly: nothing is read until it has answered.
  function initAnswered() {
    store.dispatch({ type: initKeycloak.pending.type });
    store.dispatch({ type: initKeycloak.fulfilled.type, payload: { authenticated: false } });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    clearSubmissionToken('sub-1');
    clearSubmissionToken('sub-2');
    sessionStorage.clear();
    currentSubmissionId = 'sub-1';
    store = makeStore();
    getSubmitSubmission.mockResolvedValue({
      id: 'sub-1',
      formId: 'f1',
      formName: 'Form One',
      versionNo: 3,
      workflowState: 'submitted',
      submittedAt: new Date('2026-01-02T03:04:05Z').toISOString(),
      confirmationCode: 'K7M2Q9XA',
      canEmailCopy: false,
      showConfirmationId: true,
      showSubmissionAnswers: true,
      isOwnSubmission: false,
      canPrint: true,
    });
    getSubmitSubmissionSchema.mockResolvedValue({ components: [] });
    getSubmitSubmissionData.mockResolvedValue({ data: { field: 'value' } });
  });

  it('hydrates a stored confirmation token without a mismatch', async () => {
    initAnswered();
    sessionStorage.setItem(
      'submission-access-token:sub-1',
      JSON.stringify({ token: 'confirmation-token', expiresAt: '2099-01-01T00:00:00Z' }),
    );
    const tree = (
      <Provider store={store}>
        <SWRConfig value={{ provider: () => new Map(), shouldRetryOnError: false }}>
          <SubmissionView success />
        </SWRConfig>
      </Provider>
    );
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Storage unavailable', 'SecurityError');
    });
    const html = renderToString(tree);
    expect(getItem).not.toHaveBeenCalled();
    getItem.mockRestore();

    const container = document.createElement('div');
    document.body.appendChild(container);
    container.innerHTML = html;
    expect(container.querySelector('[data-testid="loading-indicator"]')).toBeInTheDocument();
    expect(container.querySelector('[data-testid="submission-view-notfound"]')).toBeNull();
    const onRecoverableError = vi.fn();
    let root: ReturnType<typeof hydrateRoot> | undefined;
    try {
      await act(async () => {
        root = hydrateRoot(container, tree, { onRecoverableError });
      });
      await screen.findByTestId('submission-success');
      expect(onRecoverableError).not.toHaveBeenCalled();
      expect(getSubmitSubmission).toHaveBeenCalledWith(
        undefined,
        'sub-1',
        'confirmation-token',
      );
    } finally {
      await act(async () => root?.unmount());
      container.remove();
    }
  });

  it('shows not found after checking for a missing token without any submission reads', async () => {
    await act(async () => {
      render(
        <Provider store={store}>
          <SWRConfig value={{ provider: () => new Map() }}>
            <SubmissionView success />
          </SWRConfig>
        </Provider>,
      );
    });

    expect(screen.getByTestId('submission-view-notfound')).toBeInTheDocument();
    expect(getSubmitSubmission).not.toHaveBeenCalled();
    expect(getSubmitSubmissionSchema).not.toHaveBeenCalled();
    expect(getSubmitSubmissionData).not.toHaveBeenCalled();
    expect(kc.login).not.toHaveBeenCalled();
  });

  it('loads the matching token when the submission ID changes', async () => {
    initAnswered();
    storeSubmissionToken('sub-2', {
      token: 'second-token',
      expiresAt: '2099-01-01T00:00:00Z',
    });
    const view = await renderView(true);
    await screen.findByTestId('submission-success');
    getSubmitSubmission.mockClear();
    currentSubmissionId = 'sub-2';
    view.rerender(
      <Provider store={store}>
        <SWRConfig value={{ provider: () => new Map(), shouldRetryOnError: false }}>
          <SubmissionView success />
        </SWRConfig>
      </Provider>,
    );
    await waitFor(() =>
      expect(getSubmitSubmission).toHaveBeenCalledWith(undefined, 'sub-2', 'second-token'),
    );
    expect(getSubmitSubmission).not.toHaveBeenCalledWith(undefined, 'sub-2', 'confirmation-token');
  });

  it('shows the confirmation and receipt actions when session storage writes fail', async () => {
    initAnswered();
    getSubmitSubmission.mockResolvedValue({
      ...(await getSubmitSubmission()),
      canEmailCopy: true,
    });
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Storage full', 'QuotaExceededError');
    });
    try {
      await renderView(true);
      expect(await screen.findByTestId('submission-success')).toBeInTheDocument();
      expect(screen.getByTestId('submission-email-receipt')).toBeInTheDocument();
      expect(screen.getByTestId('print-submission-button')).toBeInTheDocument();
      expect(getSubmitSubmission).toHaveBeenCalledWith(
        undefined,
        'sub-1',
        'confirmation-token',
      );
    } finally {
      setItem.mockRestore();
    }
  });

  it.each([true, false])(
    'omits answers and print when disabled on page success=%s',
    async (success) => {
      initAnswered();
      getSubmitSubmission.mockResolvedValue({
        ...(await getSubmitSubmission()),
        showSubmissionAnswers: false,
        canPrint: false,
        isOwnSubmission: false,
        canEmailCopy: true,
      });
      getSubmitSubmission.mockClear();
      await renderView(success);
      await screen.findByTestId('submission-view-header');
      expect(screen.queryByTestId('submission-view-answers-card')).not.toBeInTheDocument();
      expect(screen.queryByTestId('print-submission-button')).not.toBeInTheDocument();
      expect(!!screen.queryByTestId('submission-email-receipt')).toBe(success);
      expect(getSubmitSubmissionSchema).not.toHaveBeenCalled();
      expect(getSubmitSubmissionData).not.toHaveBeenCalled();
    },
  );

  it('shows answers and print to a participant on the ordinary page despite settings', async () => {
    initAnswered();
    getSubmitSubmission.mockResolvedValue({
      ...(await getSubmitSubmission()),
      isOwnSubmission: true,
      showSubmissionAnswers: false,
      canPrint: false,
    });
    await renderView();
    expect(await screen.findByTestId('submission-view-form')).toBeInTheDocument();
    expect(screen.getByTestId('print-submission-button')).toBeInTheDocument();
  });

  it('does not reuse confirmation answers on the ordinary page', async () => {
    initAnswered();
    const submission = await getSubmitSubmission();
    getSubmitSubmission.mockImplementation((_auth, _id, token) =>
      Promise.resolve({ ...submission, showSubmissionAnswers: !!token, canPrint: false }),
    );
    storeSubmissionToken('sub-1', {
      token: 'confirmation-token',
      expiresAt: '2099-01-01T00:00:00Z',
    });

    const cache = new Map();
    const tree = (success: boolean) => (
      <Provider store={store}>
        <SWRConfig value={{ provider: () => cache, shouldRetryOnError: false }}>
          <SubmissionView key={String(success)} success={success} />
        </SWRConfig>
      </Provider>
    );
    const view = render(tree(true));
    await screen.findByTestId('submission-view-form');
    view.rerender(tree(false));
    await waitFor(() =>
      expect(getSubmitSubmission).toHaveBeenCalledWith(undefined, 'sub-1', undefined),
    );
    await screen.findByTestId('submission-view-header');
    expect(screen.queryByTestId('submission-view-answers-card')).not.toBeInTheDocument();
  });

  it('keeps an open confirmation visible after its token expires', async () => {
    initAnswered();
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-01-01T00:00:00Z'));
    storeSubmissionToken('sub-1', {
      token: 'confirmation-token',
      expiresAt: '2026-01-01T00:01:00Z',
    });
    const tree = () => (
      <Provider store={store}>
        <SWRConfig value={{ provider: () => new Map(), shouldRetryOnError: false }}>
          <SubmissionView success />
        </SWRConfig>
      </Provider>
    );
    const view = render(tree());
    await screen.findByTestId('submission-success');
    now.mockReturnValue(Date.parse('2026-01-01T00:02:00Z'));
    view.rerender(tree());
    expect(screen.getByTestId('submission-success')).toBeInTheDocument();
    now.mockRestore();
  });

  // A public-audience submission is readable without signing in, so the read must go out with no
  // token rather than waiting for one.
  it('renders for an anonymous reader', async () => {
    initAnswered();
    await renderView();
    await waitFor(() => expect(screen.getByTestId('submission-view-form')).toBeInTheDocument());
    expect(getSubmitSubmission).toHaveBeenCalledWith(undefined, 'sub-1', undefined);
    expect(screen.getByTestId('submission-view-version')).toHaveTextContent(/^Version: 3$/);
    expect(screen.getByTestId('submission-view-confirmation')).toHaveTextContent(
      /^Confirmation ID: K7M2Q9XA$/,
    );
    expect(screen.queryByTestId('submission-view-submitter')).not.toBeInTheDocument();
  });

  it('shows the review as its submitter is told it, with nothing to continue', async () => {
    initAnswered();
    getSubmitSubmission.mockResolvedValue({
      ...(await getSubmitSubmission()),
      reviewLabel: 'completed',
    });
    await renderView();

    expect(await screen.findByTestId('submission-view-status')).toHaveTextContent('Completed');
    expect(screen.queryByTestId('submission-view-continue')).not.toBeInTheDocument();
  });

  it('links a submitter asked to revise back to the form', async () => {
    initAnswered();
    getSubmitSubmission.mockResolvedValue({
      ...(await getSubmitSubmission()),
      workflowState: 'revising',
      reviewLabel: 'revisionRequested',
      canContinue: true,
    });
    await renderView();

    expect(await screen.findByTestId('submission-view-status')).toHaveTextContent(
      'Revision requested',
    );
    await act(async () => screen.getByTestId('submission-view-continue').click());

    expect(push).toHaveBeenCalledWith('/en/submit/sub-1');
  });

  it('offers no way to continue to someone who may no longer write it', async () => {
    initAnswered();
    getSubmitSubmission.mockResolvedValue({
      ...(await getSubmitSubmission()),
      workflowState: 'revising',
      reviewLabel: 'revisionRequested',
      canContinue: false,
    });
    await renderView();

    await screen.findByTestId('submission-view-status');
    expect(screen.queryByTestId('submission-view-continue')).not.toBeInTheDocument();
  });

  it('shows no confirmation line for a submission without a code', async () => {
    initAnswered();
    getSubmitSubmission.mockResolvedValue({
      id: 'sub-1',
      formId: 'f1',
      workflowState: 'draft',
      confirmationCode: null,
      showSubmissionAnswers: true,
    });
    await renderView();
    await waitFor(() => expect(screen.getByTestId('submission-view-form')).toBeInTheDocument());
    expect(screen.queryByTestId('submission-view-confirmation')).not.toBeInTheDocument();
  });

  it('renders the completed submission below the success confirmation', async () => {
    initAnswered();
    const schema = {
      components: [{ type: 'textfield', key: 'fullName', label: 'Full name', input: true }],
    };
    const answers = { fullName: 'Taylor Smith' };
    getSubmitSubmissionSchema.mockResolvedValue(schema);
    getSubmitSubmissionData.mockResolvedValue({ data: answers });

    await renderView(true);

    const form = await screen.findByTestId('submission-view-form');
    const confirmation = screen.getByText('Keep this ID.');
    expect(screen.getByTestId('submission-success')).toHaveTextContent('Submitted successfully.');
    expect(
      confirmation.compareDocumentPosition(screen.getByTestId('submission-view-header')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(confirmation.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(vi.mocked(ReadOnlyFormView).mock.lastCall?.[0]).toEqual(
      expect.objectContaining({ schema, submission: { data: answers } }),
    );
    expect(getSubmitSubmissionSchema).toHaveBeenCalledWith(
      undefined,
      'sub-1',
      'confirmation-token',
    );
    expect(getSubmitSubmissionData).toHaveBeenCalledWith(undefined, 'sub-1', 'confirmation-token');
  });

  // The submission page, which the email's link opens, looks the same as the confirmation screen.
  it.each([
    ['the confirmation screen', true],
    ['the submission page', false],
  ])(
    'lays %s out as designed: status, name, one line each, answers in a card',
    async (_, success) => {
      initAnswered();
      await renderView(success);
      const form = await screen.findByTestId('submission-view-form');
      expect(screen.getByTestId('submission-view-answers-card')).toContainElement(form);

      const status = screen.getByTestId('submission-view-status');
      const name = screen.getByRole('heading', { name: 'Form One' });
      const id = screen.getByTestId('submission-view-confirmation');
      const submitted = screen.getByTestId('submission-view-submitted');
      const version = screen.getByTestId('submission-view-version');
      [status, name, id, submitted, version].reduce((before, after) => {
        expect(
          before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
        return after;
      });
      expect(id).toHaveTextContent(/^Confirmation ID: K7M2Q9XA$/);
      expect(screen.getByTestId('submission-view-confirmation-code')).toHaveTextContent(
        /^K7M2Q9XA$/,
      );
      expect(submitted).toHaveTextContent(/^Submitted: \S/);
      expect(version).toHaveTextContent(/^Version: 3$/);
    },
  );

  describe('Confirmation ID', () => {
    const hidden = async () =>
      getSubmitSubmission.mockResolvedValue({
        ...(await getSubmitSubmission()),
        showConfirmationId: false,
      });

    it('is left off the confirmation screen, with the line about keeping it, where the form hides it', async () => {
      initAnswered();
      await hidden();
      await renderView(true);
      await screen.findByTestId('submission-view-form');
      expect(screen.getByTestId('submission-success')).toHaveTextContent('Submitted successfully.');
      expect(screen.queryByText('Keep this ID.')).not.toBeInTheDocument();
      expect(screen.queryByTestId('submission-view-confirmation')).not.toBeInTheDocument();
    });

    it('stays on the submission page whatever the setting', async () => {
      initAnswered();
      await hidden();
      await renderView(false);
      expect(await screen.findByTestId('submission-view-confirmation')).toHaveTextContent(
        'K7M2Q9XA',
      );
    });
  });

  it('claims success only on the confirmation screen', async () => {
    initAnswered();
    await renderView(false);
    await screen.findByTestId('submission-view-form');
    expect(screen.queryByTestId('submission-success')).not.toBeInTheDocument();
    expect(screen.queryByText('Submitted successfully.')).not.toBeInTheDocument();
  });

  it('links a signed-in submitter to their submissions', async () => {
    initAnswered();
    store.dispatch(setToken('token'));
    store.dispatch(setAuthenticated(true));
    await renderView(true);

    const link = await screen.findByTestId('submission-success-my-submissions');
    await act(async () => link.click());

    expect(push).toHaveBeenCalledWith('/en/my-submissions');
  });

  it('offers no submissions link to an anonymous submitter', async () => {
    initAnswered();
    await renderView(true);
    await screen.findByTestId('submission-success');
    expect(screen.queryByTestId('submission-success-my-submissions')).not.toBeInTheDocument();
  });

  it('does not claim success for an unsubmitted form', async () => {
    initAnswered();
    getSubmitSubmission.mockResolvedValue({ id: 'sub-1', workflowState: 'draft' });
    await renderView(true);
    expect(await screen.findByText('Not submitted yet.')).toBeInTheDocument();
    expect(screen.queryByTestId('submission-success')).not.toBeInTheDocument();
  });

  it('sends the token when signed in', async () => {
    initAnswered();
    store.dispatch(setToken('token'));
    store.dispatch(setAuthenticated(true));
    await renderView();
    await waitFor(() =>
      expect(getSubmitSubmission).toHaveBeenCalledWith('token', 'sub-1', undefined),
    );
  });

  it('says not found when the submission does not resolve', async () => {
    initAnswered();
    getSubmitSubmission.mockRejectedValue(new ApiError('Submission not found', 404));
    await renderView();
    await waitFor(() => expect(screen.getByTestId('submission-view-notfound')).toBeInTheDocument());
  });

  it('reports a server failure as a failed load, not a missing submission', async () => {
    initAnswered();
    getSubmitSubmissionData.mockRejectedValue(new ApiError('Request failed (500)', 500));
    await renderView();
    await waitFor(() =>
      expect(screen.getByTestId('submission-view-loaderror')).toBeInTheDocument(),
    );
    expect(screen.queryByTestId('submission-view-notfound')).not.toBeInTheDocument();
  });

  // An ended session is not a missing submission; saying "not found" hides why.
  it('distinguishes an ended session from a missing submission', async () => {
    const expired = new Error('Session expired');
    expired.name = 'SessionExpiredError';
    initAnswered();
    getSubmitSubmission.mockRejectedValue(expired);
    await renderView();
    await waitFor(() =>
      expect(screen.getByTestId('submission-view-session-expired')).toBeInTheDocument(),
    );
    expect(screen.queryByTestId('submission-view-notfound')).not.toBeInTheDocument();
  });

  // Before Keycloak answers, "no token" is the default rather than an answer. Reading there sends a
  // signed-in visitor's request anonymously, and the confirmation can be refused.
  it('reads nothing until Keycloak has answered', async () => {
    await renderView();
    expect(getSubmitSubmission).not.toHaveBeenCalled();
    expect(screen.queryByTestId('submission-view-notfound')).not.toBeInTheDocument();
  });

  // One cache entry for both identities serves a signed-in reader whatever the anonymous one was
  // allowed to see.
  it('does not serve the anonymous copy after signing in', async () => {
    initAnswered();
    getSubmitSubmission.mockImplementation((token: string | undefined) =>
      Promise.resolve({
        id: 'sub-1',
        formId: 'f1',
        formName: token ? 'Signed in view' : 'Anonymous view',
        versionNo: 3,
        workflowState: 'submitted',
        showSubmissionAnswers: true,
      }),
    );

    const view = await renderView();
    await waitFor(() => expect(screen.getByText('Anonymous view')).toBeInTheDocument());

    store.dispatch(setToken('token'));
    store.dispatch(setAuthenticated(true));
    await act(async () => {
      view.rerender(viewTree());
    });

    await waitFor(() => expect(screen.getByText('Signed in view')).toBeInTheDocument());
    expect(getSubmitSubmission).toHaveBeenCalledWith('token', 'sub-1', undefined);
  });

  describe('signing in and out', () => {
    const refused = new ApiError('Not authorized to access this submission', 401, 'read_denied');

    // Boots Keycloak through the real slice, as the header does on page load.
    const boot = async (signedIn: boolean) => {
      kc.authenticated = signedIn;
      kc.token = signedIn ? 'token' : undefined;
      kc.init.mockResolvedValueOnce(signedIn);
      await act(async () => {
        await store.dispatch(initKeycloak());
      });
    };

    let swrMutate: ReturnType<typeof useSWRConfig>['mutate'] | undefined;
    function CaptureMutate() {
      swrMutate = useSWRConfig().mutate;
      return null;
    }

    // Signed in, with SWR's mutate exposed. An anonymous read is refused.
    const renderSignedIn = async () => {
      const submission = await getSubmitSubmission();
      await boot(true);
      getSubmitSubmission.mockImplementation((token: string | undefined) =>
        token ? Promise.resolve(submission) : Promise.reject(refused),
      );
      await act(async () => {
        render(
          <Provider store={store}>
            <SWRConfig
              value={{ provider: () => new Map(), dedupingInterval: 0, shouldRetryOnError: false }}
            >
              <CaptureMutate />
              <SubmissionView />
            </SWRConfig>
          </Provider>,
        );
      });
      await screen.findByTestId('submission-view-form');
    };

    // The header's sweep once a session ends: every read emptied and read again.
    const sweepReads = () =>
      act(async () => {
        await swrMutate!(() => true, undefined, { revalidate: true });
      });

    beforeEach(() => {
      store.dispatch(clear());
      store = makeStore();
      // keycloak-js resolves logout once the redirect starts.
      kc.logout.mockResolvedValue(undefined);
    });

    afterEach(() => {
      store.dispatch(clear());
    });

    it('sends a signed-out visitor refused with 401 to sign in, back to this address', async () => {
      globalThis.history.pushState(null, '', '/en/submission/sub-1');
      await boot(false);
      getSubmitSubmission.mockRejectedValue(refused);
      kc.init.mockRejectedValueOnce(
        new Error("A 'Keycloak' instance can only be initialized once."),
      );

      await renderView();

      await waitFor(() =>
        expect(kc.login).toHaveBeenCalledWith({
          redirectUri: `${globalThis.location.origin}/en/submission/sub-1`,
        }),
      );
      expect(screen.getByRole('progressbar', { name: 'Loading...' })).toBeInTheDocument();
      expect(screen.queryByTestId('submission-view-loaderror')).not.toBeInTheDocument();
    });

    // An anonymous read would be refused, and signing in then would cancel the logout.
    it('neither reads anonymously nor signs in while logging out', async () => {
      await renderSignedIn();

      await act(async () => {
        store.dispatch(logout());
      });
      await sweepReads();

      expect(kc.logout).toHaveBeenCalled();
      expect(getSubmitSubmission).not.toHaveBeenCalledWith(undefined, 'sub-1', undefined);
      expect(kc.login).not.toHaveBeenCalled();
      expect(kc.init).toHaveBeenCalledTimes(1);
    });

    it('reports a session that ended here instead of signing in again', async () => {
      await renderSignedIn();

      await act(async () => {
        store.dispatch(clear());
      });
      await sweepReads();

      await waitFor(() =>
        expect(screen.getByTestId('submission-view-session-expired')).toBeInTheDocument(),
      );
      expect(getSubmitSubmission).not.toHaveBeenCalledWith(undefined, 'sub-1', undefined);
      expect(kc.login).not.toHaveBeenCalled();
      expect(kc.init).toHaveBeenCalledTimes(1);
    });
  });

  describe('email receipt', () => {
    it('offers it where the server says the submission can be emailed, between the links and Print', async () => {
      initAnswered();
      store.dispatch(setToken('token'));
      store.dispatch(setAuthenticated(true));
      getSubmitSubmission.mockResolvedValue({
        ...(await getSubmitSubmission()),
        canEmailCopy: true,
      });
      await renderView(true);

      const receipt = await screen.findByTestId('submission-email-receipt');
      const mine = screen.getByTestId('submission-success-my-submissions');
      const print = screen.getByText('Print');
      expect(mine.compareDocumentPosition(receipt) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(
        receipt.compareDocumentPosition(print) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it('is offered on the confirmation screen only, not on the submission page', async () => {
      initAnswered();
      getSubmitSubmission.mockResolvedValue({
        ...(await getSubmitSubmission()),
        canEmailCopy: true,
      });
      await renderView(false);
      await screen.findByTestId('submission-view-form');
      expect(screen.queryByTestId('submission-email-receipt')).not.toBeInTheDocument();
    });

    it('is left out where the server says no', async () => {
      initAnswered();
      getSubmitSubmission.mockResolvedValue({
        ...(await getSubmitSubmission()),
        canEmailCopy: false,
      });
      await renderView(true);
      await screen.findByTestId('submission-success');
      expect(screen.queryByTestId('submission-email-receipt')).not.toBeInTheDocument();
    });
  });

  describe('file download links', () => {
    const fileSchema = {
      components: [
        { type: 'textfield', key: 'name' },
        { type: 'bcgov-file', key: 'attachment', image: true },
      ],
    };

    it('marks file components uploadOnly without image mode for an anonymous caller', async () => {
      initAnswered();
      getSubmitSubmissionSchema.mockResolvedValue(fileSchema);

      await renderView(false);
      await screen.findByTestId('submission-view-form');

      expect(vi.mocked(ReadOnlyFormView).mock.lastCall?.[0]).toEqual(
        expect.objectContaining({
          schema: {
            components: [
              { type: 'textfield', key: 'name' },
              { type: 'bcgov-file', key: 'attachment', image: false, uploadOnly: true },
            ],
          },
        }),
      );
    });

    it('also hides file links from signed-in non-participants', async () => {
      initAnswered();
      store.dispatch(setToken('token'));
      store.dispatch(setAuthenticated(true));
      getSubmitSubmissionSchema.mockResolvedValue(fileSchema);
      await renderView();
      await screen.findByTestId('submission-view-form');
      expect(vi.mocked(ReadOnlyFormView).mock.lastCall?.[0]).toEqual(
        expect.objectContaining({
          schema: expect.objectContaining({
            components: expect.arrayContaining([
              expect.objectContaining({ key: 'attachment', uploadOnly: true, image: false }),
            ]),
          }),
        }),
      );
    });

    it('keeps file components unchanged for a submission participant', async () => {
      initAnswered();
      store.dispatch(setToken('token'));
      store.dispatch(setAuthenticated(true));
      getSubmitSubmissionSchema.mockResolvedValue(fileSchema);
      getSubmitSubmission.mockResolvedValue({
        ...(await getSubmitSubmission()),
        isOwnSubmission: true,
      });

      await renderView(false);
      await screen.findByTestId('submission-view-form');

      expect(vi.mocked(ReadOnlyFormView).mock.lastCall?.[0]).toEqual(
        expect.objectContaining({ schema: fileSchema }),
      );
    });
  });
});
