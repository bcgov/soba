const mockGate = jest.fn();
jest.mock('../../../src/core/db/repos/featureRepo', () => ({
  getFeatureGateCached: (...args: unknown[]) => mockGate(...args),
}));
const mockGrant = jest.fn();
jest.mock('../../../src/core/db/repos/featureScopeRepo', () => ({
  hasActiveFeatureGrant: (...args: unknown[]) => mockGrant(...args),
}));

import { Features, type FeatureCode } from '../../../src/core/db/codes';
import type { FeatureGate } from '../../../src/core/db/repos/featureRepo';
import { JobCancelledError } from '../../../src/core/jobs/errors';
import { checkJobFeatures } from '../../../src/core/jobs/features';

const JOB = { workspaceId: 'w1', formId: 'f1' };
const ON: FeatureGate = { enabled: true, availability: 'fixed' };
const OFF: FeatureGate = { enabled: false, availability: 'fixed' };
const SCOPED: FeatureGate = { enabled: true, availability: 'scoped' };

const gates = (states: Partial<Record<FeatureCode, FeatureGate>>) =>
  mockGate.mockImplementation((code: FeatureCode) => Promise.resolve(states[code] ?? null));

beforeEach(() => {
  jest.resetAllMocks();
});

describe('checkJobFeatures', () => {
  it('passes when every required feature is available', async () => {
    gates({ notifications: ON, templates: ON });
    await expect(
      checkJobFeatures([Features.notifications, Features.templates], JOB),
    ).resolves.toBeUndefined();
  });

  it('passes an empty list without reading a feature', async () => {
    await expect(checkJobFeatures([], JOB)).resolves.toBeUndefined();
    expect(mockGate).not.toHaveBeenCalled();
  });

  it('cancels the job, naming the first feature that is off', async () => {
    gates({ notifications: ON, templates: OFF, files: OFF });
    await expect(
      checkJobFeatures([Features.notifications, Features.templates, Features.files], JOB),
    ).rejects.toThrow(new JobCancelledError('Feature not available: templates'));
  });

  it('ends the job cancelled rather than failed', async () => {
    gates({ files: OFF });
    await expect(checkJobFeatures([Features.files], JOB)).rejects.toBeInstanceOf(JobCancelledError);
  });

  it("checks a scoped feature against the job's workspace and form", async () => {
    gates({ 'post-submission-email-package': SCOPED });
    mockGrant.mockImplementation(({ workspaceId, formId }: typeof JOB) =>
      Promise.resolve(workspaceId === 'w1' && formId === 'f1'),
    );
    const required = [Features.post_submission_email_package];

    await expect(checkJobFeatures(required, JOB)).resolves.toBeUndefined();
    await expect(checkJobFeatures(required, { workspaceId: 'w1', formId: 'f2' })).rejects.toThrow(
      'Feature not available: post-submission-email-package',
    );
  });

  // Not a cancel, so the job retries.
  it('passes on a failed read', async () => {
    mockGate.mockRejectedValue(new Error('connection lost'));
    const error = await checkJobFeatures([Features.files], JOB).catch((err: unknown) => err);
    expect(error).toEqual(new Error('connection lost'));
    expect(error).not.toBeInstanceOf(JobCancelledError);
  });
});
