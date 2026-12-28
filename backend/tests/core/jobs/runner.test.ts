const mockClaim = jest.fn();
const mockFinish = jest.fn();
jest.mock('../../../src/core/db/repos/jobRepo', () => ({
  claimJobs: (...args: unknown[]) => mockClaim(...args),
  finishJob: (...args: unknown[]) => mockFinish(...args),
}));
const mockGate = jest.fn();
jest.mock('../../../src/core/db/repos/featureRepo', () => ({
  getFeatureGateCached: (...args: unknown[]) => mockGate(...args),
}));
jest.mock('../../../src/core/db/client', () => ({ db: {}, quietDb: {} }));

import pino from 'pino';
import { Features } from '../../../src/core/db/codes';
import type { ClaimedJob } from '../../../src/core/db/repos/jobRepo';
import { JobRegistry } from '../../../src/core/jobs/registry';
import { JobRunner } from '../../../src/core/jobs/runner';
import { getJobSettings } from '../../../src/core/jobs/settings';

const TYPE = 'test-job';
const CLAIMED = {
  id: 'job-1',
  type: TYPE,
  workspaceId: 'w1',
  formId: 'f1',
  submissionId: null,
  revisionId: null,
  parentJobId: null,
  params: {},
  createdBy: 'u1',
  createdAt: new Date('2026-11-01T09:00:00Z'),
  attempts: 1,
  maxAttempts: 3,
  requeueCount: 0,
  lastRequeuedAt: null,
  lastRequeuedBy: null,
  claimToken: 'claim-1',
} as ClaimedJob;

/** Runs one claimed job to its recorded finish, with its required feature on or off. */
const finishOf = async (enabled: boolean, handler: () => Promise<void>): Promise<unknown> => {
  mockGate.mockResolvedValue({ enabled, availability: 'fixed' });
  mockClaim.mockResolvedValueOnce([CLAIMED]).mockResolvedValue([]);
  const finished = new Promise<unknown>((resolve) => {
    mockFinish.mockImplementation((_id: string, _token: string, finish: unknown) => {
      resolve(finish);
      return Promise.resolve(true);
    });
  });
  const registry = new JobRegistry().register({
    type: TYPE,
    pool: 'light',
    requiredFeatures: [Features.files],
    run: handler,
  });
  const runner = new JobRunner(
    registry,
    { ...getJobSettings(), pools: ['light'] },
    pino({ level: 'silent' }),
  );
  runner.start();
  runner.nudge('light');
  try {
    return await finished;
  } finally {
    await runner.stop();
  }
};

beforeEach(() => {
  jest.resetAllMocks();
});

describe('JobRunner', () => {
  it('ends a job cancelled without running it when a feature it requires is off', async () => {
    const handler = jest.fn(() => Promise.resolve());
    await expect(finishOf(false, handler)).resolves.toEqual({
      kind: 'cancelled',
      error: 'Feature not available: files',
    });
    expect(handler).not.toHaveBeenCalled();
  });

  it('runs the job when the features it requires are on', async () => {
    const handler = jest.fn(() => Promise.resolve());
    await expect(finishOf(true, handler)).resolves.toEqual({ kind: 'succeeded' });
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
