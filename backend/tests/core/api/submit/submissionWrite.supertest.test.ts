jest.mock('../../../../src/core/container', () => ({
  submissionsApiService: { save: jest.fn(), submit: jest.fn() },
  formVersionService: {},
}));
jest.mock('../../../../src/core/db/repos/submitterSubmissionRepo', () => ({
  findSubmitterSubmission: jest.fn(),
}));
jest.mock('../../../../src/core/db/repos/submissionRepo', () => ({
  ...jest.requireActual('../../../../src/core/db/repos/submissionRepo'),
  getSubmissionRevisionById: jest.fn(),
}));

import express from 'express';
import request from 'supertest';
import { submitRouter } from '../../../../src/core/api/submit';
import { submissionsApiService } from '../../../../src/core/container';
import { findSubmitterSubmission } from '../../../../src/core/db/repos/submitterSubmissionRepo';
import { getSubmissionRevisionById } from '../../../../src/core/db/repos/submissionRepo';
import { coreErrorHandler } from '../../../../src/core/middleware/errorHandler';
import { storedSubmission } from './storedSubmission';

const save = jest.mocked(submissionsApiService.save);
const submit = jest.mocked(submissionsApiService.submit);
const mockRead = jest.mocked(findSubmitterSubmission);
const mockRevision = jest.mocked(getSubmissionRevisionById);

// Stands in for checkJwt + resolveActorOrPublic, which need a signed token; everything after is real.
function buildApp(caller: 'signedIn' | 'anonymous' = 'anonymous') {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    if (caller === 'signedIn') {
      req.user = { providerCode: 'idir', profile: { displayLabel: 'Signed In' } } as never;
      req.actorId = 'u1';
      next();
      return;
    }
    req.actorId = 'public-user';
    req.idpType = 'public';
    next();
  });
  app.use('/api/v1/submit', submitRouter);
  app.use(coreErrorHandler);
  return app;
}

const SUBMISSION_ID = '01a12d03-75a8-73bc-a106-ce3787ee9a1e';
const revisionId = '01a12d03-761e-70a8-9eb2-b5113a6cb3e5';
const baseRevisionId = '01a12d03-7640-748f-b008-2c331de67244';

beforeEach(() => {
  save.mockReset();
  submit.mockReset();
  mockRead.mockReset();
  mockRevision.mockReset();
  mockRevision.mockResolvedValue(null);
});

describe('POST /submit/submissions/:id/{save,submit}', () => {
  it.each([
    ['save', 'no revision ids', { data: {} }],
    ['submit', 'no revision ids', { data: {} }],
    ['submit', 'only revisionId', { data: {}, revisionId }],
    ['submit', 'only baseRevisionId', { data: {}, baseRevisionId }],
  ])('refuses a %s with %s', async (action, _label, body) => {
    const res = await request(buildApp())
      .post(`/api/v1/submit/submissions/${SUBMISSION_ID}/${action}`)
      .send(body);

    expect(res.status).toBe(400);
    expect(save).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });

  it.each(['save', 'submit'])(
    'refuses a %s on a draft of a form with no published version with 409 form_unpublished',
    async (action) => {
      mockRead.mockResolvedValue(storedSubmission({ form: { publishedVersionId: null } }));

      const res = await request(buildApp('signedIn'))
        .post(`/api/v1/submit/submissions/${SUBMISSION_ID}/${action}`)
        .send({ data: {}, revisionId, baseRevisionId });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('form_unpublished');
      expect(save).not.toHaveBeenCalled();
      expect(submit).not.toHaveBeenCalled();
    },
  );

  it('lets a submit on a revising submission of a form with no published version pass the guard', async () => {
    mockRead.mockResolvedValue(
      storedSubmission({ workflowState: 'revising', form: { publishedVersionId: null } }),
    );

    await request(buildApp('signedIn'))
      .post(`/api/v1/submit/submissions/${SUBMISSION_ID}/submit`)
      .send({ data: {}, revisionId, baseRevisionId });

    expect(submit).toHaveBeenCalledTimes(1);
  });
});
