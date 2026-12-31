jest.mock('../../../src/core/db/repos/submitterSubmissionRepo', () => ({
  findSubmitterSubmission: jest.fn(),
}));

import type { NextFunction, Request, Response } from 'express';
import {
  getAuthorizedSubmissionId,
  requireUploadAccess,
} from '../../../src/features/files/uploadAccess';
import { findSubmitterSubmission } from '../../../src/core/db/repos/submitterSubmissionRepo';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../../src/core/errors';
import { storedSubmission } from '../../core/api/submit/storedSubmission';

const mockRead = jest.mocked(findSubmitterSubmission);

const SUBMISSION_ID = '0199f6a0-0000-7000-8000-000000000010';

const upload = (
  query: Record<string, unknown> = { submissionId: SUBMISSION_ID },
  headers: Record<string, string> = {},
) =>
  ({
    actorId: 'u1',
    user: { providerCode: 'idir', profile: {} } as Express.User,
    headers,
    params: {},
    query,
  }) as unknown as Request;

const anonymousUpload = () =>
  ({
    actorId: 'public-user',
    idpType: 'public',
    headers: {},
    params: {},
    query: { submissionId: SUBMISSION_ID },
  }) as unknown as Request;

const makeRes = () =>
  ({
    locals: {} as Record<string, unknown>,
    setHeader: jest.fn(),
  }) as unknown as Response;

const run = async (req: Request, res: Response = makeRes()) => {
  const next = jest.fn() as jest.MockedFunction<NextFunction>;
  await requireUploadAccess(req, res, next);
  return { next, res };
};

beforeEach(() => {
  mockRead.mockReset();
  mockRead.mockResolvedValue(storedSubmission());
});

describe('requireUploadAccess', () => {
  it.each(['draft', 'opened'])(
    'lets a caller who may write upload to a %s submission and stores the authorized id',
    async (workflowState) => {
      mockRead.mockResolvedValue(storedSubmission({ workflowState }));
      const req = upload({ submissionId: SUBMISSION_ID.toUpperCase() });
      const { next, res } = await run(req);
      expect(mockRead).toHaveBeenCalledWith({
        submissionId: SUBMISSION_ID,
        actorId: 'u1',
        idpCode: 'idir',
      });
      expect(next).toHaveBeenCalledWith();
      expect(req.coreContext).toMatchObject({ workspaceId: 'ws1', formId: 'f1', actorId: 'u1' });
      expect(getAuthorizedSubmissionId(res)).toBe(SUBMISSION_ID);
      expect(res.setHeader).not.toHaveBeenCalled();
    },
  );

  it('refuses access before revealing the state, 403 signed in and 401 anonymous', async () => {
    mockRead.mockResolvedValue(
      storedSubmission({ workflowState: 'submitted', form: { permissions: [] } }),
    );
    const signedIn = await run(upload());
    const signedInError = signedIn.next.mock.calls[0][0];
    expect(signedInError).toBeInstanceOf(ForbiddenError);
    expect(signedInError).toMatchObject({ code: 'write_denied' });
    expect(signedIn.res.setHeader).toHaveBeenCalledWith('Connection', 'close');
    const anon = await run(anonymousUpload());
    expect(anon.next).toHaveBeenCalledWith(expect.any(UnauthorizedError));
    expect(anon.res.setHeader).toHaveBeenCalledWith('Connection', 'close');
  });

  it('refuses a caller without a grant', async () => {
    mockRead.mockResolvedValue(storedSubmission({ role: null }));
    const { next, res } = await run(upload());
    expect(next).toHaveBeenCalledWith(expect.any(ForbiddenError));
    expect(res.setHeader).toHaveBeenCalledWith('Connection', 'close');
  });

  it('keeps the connection when the refused body declares an allowed size', async () => {
    mockRead.mockResolvedValue(storedSubmission({ role: null }));
    const { next, res } = await run(
      upload({ submissionId: SUBMISSION_ID }, { 'content-length': '1000' }),
    );
    expect(next).toHaveBeenCalledWith(expect.any(ForbiddenError));
    expect(res.setHeader).not.toHaveBeenCalled();
  });

  it('is a 409 for a writer on a submitted submission', async () => {
    mockRead.mockResolvedValue(storedSubmission({ workflowState: 'submitted' }));
    const { next, res } = await run(upload());
    const error = next.mock.calls[0][0];
    expect(error).toBeInstanceOf(ConflictError);
    expect(error).toMatchObject({ code: 'upload_closed' });
    expect(res.setHeader).toHaveBeenCalledWith('Connection', 'close');
  });

  it.each(['draft', 'opened'])(
    'is a 409 form_unpublished for a writer on a %s submission of an unpublished form',
    async (workflowState) => {
      mockRead.mockResolvedValue(
        storedSubmission({ workflowState, form: { publishedVersionId: null } }),
      );
      const { next } = await run(upload());
      const error = next.mock.calls[0][0];
      expect(error).toBeInstanceOf(ConflictError);
      expect(error).toMatchObject({
        code: 'form_unpublished',
        message: 'Form is not accepting submissions',
      });
    },
  );

  it('is a 404 when the submission is not live', async () => {
    mockRead.mockResolvedValue(null);
    const { next, res } = await run(upload());
    const error = next.mock.calls[0][0];
    expect(error).toBeInstanceOf(NotFoundError);
    expect(error).toMatchObject({ code: 'submission_not_found' });
    expect(res.setHeader).toHaveBeenCalledWith('Connection', 'close');
  });

  it.each([
    ['missing', {}],
    ['non-UUID', { submissionId: 'not-a-uuid' }],
  ])('rejects %s submissionId with 400 upload_invalid and no read', async (_label, query) => {
    const { next, res } = await run(upload(query));
    const error = next.mock.calls[0][0];
    expect(error).toBeInstanceOf(ValidationError);
    expect(error).toMatchObject({ code: 'upload_invalid' });
    expect(res.setHeader).toHaveBeenCalledWith('Connection', 'close');
    expect(mockRead).not.toHaveBeenCalled();
  });
});
