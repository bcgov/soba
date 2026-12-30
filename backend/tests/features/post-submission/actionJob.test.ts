import { z } from 'zod';
import type { PostSubmissionActionPluginDefinition } from '../../../src/core/integrations/post-submission-action/PostSubmissionActionPluginDefinition';
import type { JobFacts } from '../../../src/core/jobs/facts';
import { getJobSettings } from '../../../src/core/jobs/settings';
import { actionJobDefinitions, nextStepJob } from '../../../src/features/post-submission/actionJob';
import type { ActionJobParams } from '../../../src/features/post-submission/params';

jest.mock('../../../src/core/db/client', () => ({ db: {}, quietDb: {} }));

const run = () => Promise.resolve();

const plugin = (
  job: Partial<PostSubmissionActionPluginDefinition['job']> = {},
  steps?: PostSubmissionActionPluginDefinition['steps'],
): PostSubmissionActionPluginDefinition => ({
  code: 'post-submission-test',
  metadata: { code: 'post-submission-test', name: 'Test' },
  scopes: ['form'],
  optionsSchema: z.object({}),
  job: { pool: 'heavy', requiredFeatures: [], run, ...job },
  steps,
});

describe('actionJobDefinitions', () => {
  it("takes the first step's settings from the plugin's job", () => {
    expect(
      actionJobDefinitions(
        plugin({
          maxAttempts: 8,
          timeoutMs: 900_000,
          resultRetentionDays: 30,
        }),
      ),
    ).toEqual([
      expect.objectContaining({
        type: 'post-submission-test',
        pool: 'heavy',
        maxAttempts: 8,
        timeoutMs: 900_000,
        resultRetentionDays: 30,
      }),
    ]);
  });

  it('leaves unset what the plugin leaves unset', () => {
    const [definition] = actionJobDefinitions(plugin());
    expect(definition.resultRetentionDays).toBeUndefined();
  });

  it('adds a job type for each later step, typed by the code and the step, with its settings', () => {
    const definitions = actionJobDefinitions(
      plugin({}, [
        { name: 'send-email', pool: 'light', requiredFeatures: [], maxAttempts: 12, run },
        { name: 'tidy', pool: 'light', requiredFeatures: [], timeoutMs: 60_000, run },
      ]),
    );
    expect(
      definitions.map(({ type, pool, maxAttempts, timeoutMs }) => ({
        type,
        pool,
        maxAttempts,
        timeoutMs,
      })),
    ).toEqual([
      { type: 'post-submission-test', pool: 'heavy', maxAttempts: undefined, timeoutMs: undefined },
      {
        type: 'post-submission-test:send-email',
        pool: 'light',
        maxAttempts: 12,
        timeoutMs: undefined,
      },
      {
        type: 'post-submission-test:tidy',
        pool: 'light',
        maxAttempts: undefined,
        timeoutMs: 60_000,
      },
    ]);
  });
});

describe("a step's required features", () => {
  const steps: PostSubmissionActionPluginDefinition['steps'] = [
    { name: 'send-email', pool: 'light', requiredFeatures: ['notifications'], run },
  ];
  const requiredOf = (definition: PostSubmissionActionPluginDefinition) =>
    actionJobDefinitions(definition).map(({ requiredFeatures }) => requiredFeatures);

  it("are post-submission, the action's own feature and the step's", () => {
    const action = {
      ...plugin({ requiredFeatures: ['templates'] }, steps),
      featureCode: 'post-submission-email' as const,
    };
    expect(requiredOf(action)).toEqual([
      ['post-submission', 'post-submission-email', 'templates'],
      ['post-submission', 'post-submission-email', 'notifications'],
    ]);
  });

  it("are post-submission and the step's for an action without a feature of its own", () => {
    expect(requiredOf(plugin({}, steps))).toEqual([
      ['post-submission'],
      ['post-submission', 'notifications'],
    ]);
  });
});

describe('nextStepJob', () => {
  const params: ActionJobParams = {
    options: { to: ['staff@example.com'] },
    source: { scope: 'form', settingId: 'setting-1', version: 2 },
  };
  // As stored, with a key the parser drops.
  const stored: Record<string, unknown> = { ...params, recordedAt: '2026-11-18T00:00:00Z' };
  const job = {
    id: 'step-1',
    formId: 'f1',
    submissionId: 's1',
    revisionId: 'r1',
    createdBy: 'u1',
    params: stored,
  } as JobFacts;

  it('is a child with the same ids and params as stored, deduped per parent', () => {
    expect(
      nextStepJob(
        job,
        {
          type: 'post-submission-test:send-email',
          pool: 'light',
          requiredFeatures: [],
          maxAttempts: 12,
          run,
        },
        params,
      ),
    ).toEqual({
      type: 'post-submission-test:send-email',
      formId: 'f1',
      submissionId: 's1',
      revisionId: 'r1',
      actionConfigId: 'setting-1',
      createdBy: 'u1',
      params: stored,
      dedupeKey: 'post-submission-test:send-email:step-1',
      maxAttempts: 12,
    });
  });

  it('takes JOB_MAX_ATTEMPTS for a step that sets no attempts', () => {
    const next = {
      type: 'post-submission-test:tidy',
      pool: 'light' as const,
      requiredFeatures: [],
      run,
    };
    expect(nextStepJob(job, next, params).maxAttempts).toBe(getJobSettings().maxAttempts);
  });
});
