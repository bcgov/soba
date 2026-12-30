jest.mock('../../../src/core/db/client', () => ({ db: {}, quietDb: {} }));
jest.mock('../../../src/core/services/systemUser', () => ({
  getSystemUser: () => Promise.resolve({ id: 'system' }),
}));
jest.mock('../../../src/core/db/repos/submissionRepo', () => ({
  findSubmittedRevisionNo: () => Promise.resolve(1),
}));
const mockRender = jest.fn();
jest.mock('../../../src/features/document-generation/service', () => ({
  jobDocumentService: { renderRevision: (...args: unknown[]) => mockRender(...args) },
}));
const mockOpen = jest.fn();
jest.mock('../../../src/features/files/service', () => ({
  filesService: { getForSubmission: (...args: unknown[]) => mockOpen(...args) },
}));
const mockSend = jest.fn();
jest.mock('../../../src/features/notifications/jobNotifications', () => ({
  jobNotifications: () => ({
    enabled: () => Promise.resolve(true),
    sendEmail: (...args: unknown[]) => mockSend(...args),
    handled: () => Promise.resolve({ recipients: new Set<string>(), anySent: false }),
    emailRoom: () => Promise.resolve({ room: 3000, resetInMs: 3_600_000, pauseLeftMs: null }),
  }),
}));

import pino from 'pino';
import type { PostSubmissionActionSubmission } from '../../../src/core/integrations/post-submission-action/PostSubmissionActionPluginDefinition';
import { JobCancelledError } from '../../../src/core/jobs/errors';
import type { JobFacts } from '../../../src/core/jobs/facts';
import { actionServices } from '../../../src/features/post-submission/actionServices';

const REVISION_ID = '0190f3a2-7c1e-7a4b-9d2e-5f6a7b8c9d0e';
const FILE_ID = '0190f3a2-7c1e-7a4b-9d2e-5f6a7b8c9d0f';
const OFF = new JobCancelledError('Feature not available: post-submission');

const checkFeatures = jest.fn<Promise<void>, []>();
const services = actionServices(
  {
    job: { id: 'job-1' } as JobFacts,
    checkFeatures,
    signal: new AbortController().signal,
    log: pino({ level: 'silent' }),
  },
  { id: 's1', workspaceId: 'w1', formId: 'f1' } as PostSubmissionActionSubmission,
);

const render = () => services.documents.render({ revisionId: REVISION_ID, answers: {} });
const open = () => services.files.open(FILE_ID);
const send = () =>
  services.notifications.sendToEach(['a@example.com'], {
    subject: 'Subject',
    body: 'Body',
    bodyType: 'text',
  });

beforeEach(() => {
  jest.resetAllMocks();
  mockRender.mockResolvedValue({ status: 'busy' });
  mockOpen.mockResolvedValue('notfound');
  mockSend.mockResolvedValue({ outcome: 'accepted', httpStatus: null, audited: true });
});

describe('actionServices', () => {
  it.each([
    ['a render', render, mockRender],
    ['a file open', open, mockOpen],
    ['a send', send, mockSend],
  ])("checks the job's features before %s", async (_case, act, effect) => {
    checkFeatures.mockResolvedValue();
    await act();
    expect(effect).toHaveBeenCalledTimes(1);

    effect.mockClear();
    checkFeatures.mockRejectedValue(OFF);
    await expect(act()).rejects.toBe(OFF);
    expect(effect).not.toHaveBeenCalled();
  });
});
