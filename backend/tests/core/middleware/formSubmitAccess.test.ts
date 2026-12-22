jest.mock('../../../src/core/services/submissionAccessToken', () => ({
  ...jest.requireActual('../../../src/core/services/submissionAccessToken'),
  validate: jest.fn(),
}));

import type { NextFunction, Request, RequestHandler, Response } from 'express';
import {
  requireSignedInSubmitter,
  requireSubmissionDelete,
  requireSubmissionRead,
  requireSubmissionWrite,
} from '../../../src/core/middleware/formSubmitAccess';
import type { SubmitterSubmission } from '../../../src/core/db/repos/submitterSubmissionRepo';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from '../../../src/core/errors';
import { log } from '../../../src/core/logging';
import { validate } from '../../../src/core/services/submissionAccessToken';
import { storedSubmission } from '../api/submit/storedSubmission';

const res = {} as Response;
const mockValidate = jest.mocked(validate);

function makeReq(opts: {
  authed?: boolean;
  stored?: SubmitterSubmission;
  routePath?: string;
  token?: string;
}): Request {
  return {
    actorId: opts.authed ? 'u1' : 'public-user',
    user: opts.authed ? ({ providerCode: 'idir', profile: {} } as Express.User) : undefined,
    idpType: opts.authed ? undefined : 'public',
    params: { id: 's1' },
    route: { path: opts.routePath ?? '/submissions/:id' },
    headers: opts.token === undefined ? {} : { 'x-submission-token': opts.token },
    submitterSubmission: opts.stored,
  } as unknown as Request;
}

const run = async (guard: RequestHandler, req: Request) => {
  const next = jest.fn() as jest.MockedFunction<NextFunction>;
  await guard(req, res, next);
  return next;
};

beforeEach(() => {
  mockValidate.mockReset().mockReturnValue(false);
});

describe('submit guards decide from the stored read', () => {
  it('lets a grant holder read and stores token validity for the handler', async () => {
    mockValidate.mockReturnValue(true);
    const req = makeReq({
      authed: true,
      stored: storedSubmission({ workflowState: 'submitted' }),
      token: 'valid-token',
    });
    const next = await run(requireSubmissionRead, req);
    expect(next).toHaveBeenCalledWith();
    expect(req.submissionAccessTokenValid).toBe(true);
    expect(mockValidate).toHaveBeenCalledWith('valid-token', 's1', 'u1');
  });

  it.each(['/submissions/:id/data', '/submissions/:id/schema', '/submissions/:id/fill'])(
    'applies answer visibility to token-based reads of %s, but not participant reads',
    async (routePath) => {
      mockValidate.mockReturnValue(true);
      const stored = storedSubmission({
        workflowState: 'submitted',
        form: { showSubmissionAnswers: false },
      });
      const confirmation = await run(
        requireSubmissionRead,
        makeReq({ authed: true, stored, token: 'valid-token' }),
      );
      const participant = await run(
        requireSubmissionRead,
        makeReq({ authed: true, stored, routePath }),
      );
      const tokenRead = await run(
        requireSubmissionRead,
        makeReq({ authed: true, stored, routePath, token: 'valid-token' }),
      );

      expect(confirmation).toHaveBeenCalledWith();
      expect(participant).toHaveBeenCalledWith();
      expect(tokenRead.mock.calls[0][0]).toBeInstanceOf(NotFoundError);
      expect(tokenRead.mock.calls[0][0]).toMatchObject({
        statusCode: 404,
        code: 'submission_not_found',
      });

      stored.form.showSubmissionAnswers = true;
      expect(
        await run(
          requireSubmissionRead,
          makeReq({ authed: true, stored, routePath, token: 'valid-token' }),
        ),
      ).toHaveBeenCalledWith();
    },
  );

  it('refuses a read without a grant, 403 signed in and 401 anonymous', async () => {
    const stored = storedSubmission({ role: null });
    expect(
      await run(requireSubmissionRead, makeReq({ authed: true, stored })),
    ).toHaveBeenCalledWith(expect.any(ForbiddenError));
    expect(await run(requireSubmissionRead, makeReq({ stored }))).toHaveBeenCalledWith(
      expect.any(UnauthorizedError),
    );
  });

  it.each([
    ['a grant and the submit permission', storedSubmission(), undefined],
    [
      'a grant without the submit permission',
      storedSubmission({ form: { permissions: [] } }),
      ForbiddenError,
    ],
    ['the submit permission without a grant', storedSubmission({ role: null }), ForbiddenError],
    [
      'a submitted submission, which is held, not refused',
      storedSubmission({ workflowState: 'submitted' }),
      undefined,
    ],
  ])('decides a write for %s', async (_label, stored, refusal) => {
    const next = await run(requireSubmissionWrite, makeReq({ authed: true, stored }));
    if (refusal) expect(next).toHaveBeenCalledWith(expect.any(refusal));
    else expect(next).toHaveBeenCalledWith();
  });

  it('refuses an anonymous write on a submitted submission with 409 submission_closed and logs a warning', async () => {
    const warn = jest.spyOn(log, 'warn').mockImplementation(() => undefined);
    try {
      const stored = storedSubmission({
        workflowState: 'submitted',
        form: { audienceMode: 'public', permissions: [] },
      });
      const next = await run(requireSubmissionWrite, makeReq({ stored }));
      expect(next).toHaveBeenCalledWith(expect.any(ConflictError));
      expect(next.mock.calls[0][0]).toMatchObject({
        code: 'submission_closed',
        message: 'Submission is submitted and can no longer be changed',
      });
      expect(warn).toHaveBeenCalledWith(
        {
          operation: 'write',
          code: 'submission_closed',
          formId: 'f1',
          submissionId: 's1',
          actorId: 'public-user',
        },
        'Submit-mode write refused: submission closed',
      );
    } finally {
      warn.mockRestore();
    }
  });

  it('allows an anonymous write on a submission sent back to revise', async () => {
    const stored = storedSubmission({
      workflowState: 'revising',
      form: { audienceMode: 'public', permissions: [] },
    });
    expect(await run(requireSubmissionWrite, makeReq({ stored }))).toHaveBeenCalledWith();
  });

  it.each([
    ['the signed-in owner of a draft', true, storedSubmission(), undefined],
    ['a collaborator', true, storedSubmission({ role: 'collaborator' }), ForbiddenError],
    ['the public user', false, storedSubmission(), UnauthorizedError],
    [
      'the owner, once submitted',
      true,
      storedSubmission({ workflowState: 'submitted' }),
      ConflictError,
    ],
  ])('decides a delete by %s', async (_label, authed, stored, refusal) => {
    const next = await run(requireSubmissionDelete, makeReq({ authed, stored }));
    if (refusal) expect(next).toHaveBeenCalledWith(expect.any(refusal));
    else expect(next).toHaveBeenCalledWith();
  });

  it('says why a submitted submission cannot be deleted', async () => {
    const stored = storedSubmission({ workflowState: 'submitted' });
    const next = await run(requireSubmissionDelete, makeReq({ authed: true, stored }));
    expect(next.mock.calls[0][0]).toMatchObject({
      message: 'Submission is submitted and can no longer be deleted',
    });
  });

  it.each([requireSubmissionRead, requireSubmissionWrite, requireSubmissionDelete])(
    'fails as a server error when nothing was loaded (%#)',
    async (guard) => {
      const error = (await run(guard, makeReq({ authed: true }))).mock.calls[0][0];
      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(AppError);
    },
  );

  it('lets a signed-in caller list their own forms and submissions', () => {
    const next = jest.fn() as jest.MockedFunction<NextFunction>;
    requireSignedInSubmitter(makeReq({ authed: true }), res, next);
    expect(next).toHaveBeenCalledWith();
  });

  it('refuses the public caller a list of their own, with a 401', () => {
    const next = jest.fn() as jest.MockedFunction<NextFunction>;
    requireSignedInSubmitter(makeReq({}), res, next);
    expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedError));
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ code: 'sign_in_required' }));
  });
});
