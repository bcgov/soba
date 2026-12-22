import { Readable } from 'node:stream';
import express from 'express';
import request from 'supertest';

const mockGetSubmissionFileByFileId = jest.fn();
jest.mock('../../../src/core/db/repos/submissionFileRepo', () => ({
  getSubmissionFileByFileId: (...args: unknown[]) => mockGetSubmissionFileByFileId(...args),
}));

const mockFindSubmitterSubmission = jest.fn();
jest.mock('../../../src/core/db/repos/submitterSubmissionRepo', () => ({
  findSubmitterSubmission: (...args: unknown[]) => mockFindSubmitterSubmission(...args),
}));

jest.mock('../../../src/core/db/repos/featureRepo', () => ({
  isFeatureEnabledCached: jest.fn().mockResolvedValue(true),
}));

const mockGetFile = jest.fn();
jest.mock('../../../src/core/integrations/plugins/PluginRegistry', () => ({
  getStorageAdapter: () => ({ getFile: (...args: unknown[]) => mockGetFile(...args) }),
}));

import { noIndex } from '../../../src/core/middleware/noIndex';
import { coreErrorHandler } from '../../../src/core/middleware/errorHandler';
import { filesRouter } from '../../../src/features/files/route';
import { filesService } from '../../../src/features/files/service';
import { storedSubmission } from '../../core/api/submit/storedSubmission';

const FILE_ID = '0199f6a0-0000-7000-8000-000000000010';
const MISSING_ID = '0199f6a0-0000-7000-8000-000000000099';
const SUBMISSION_ID = '0199f6a0-0000-7000-8000-000000000020';

const FILE_RECORD = {
  id: FILE_ID,
  workspaceId: 'ws1',
  profile: 'default',
  backendRef: 'memory:ref-1',
  filename: 'report.txt',
  contentType: 'text/plain',
  size: 5,
  createdBy: 'owner-1',
  updatedBy: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

type CallerKind = 'anonymous' | 'participant' | 'nonParticipant';

function buildApp(caller: CallerKind): express.Express {
  const app = express();
  app.use(
    '/files',
    noIndex,
    (req, _res, next) => {
      if (caller === 'anonymous') {
        req.actorId = 'public-user';
        req.idpType = 'public';
      } else {
        req.user = { providerCode: 'idir', profile: {} } as unknown as Express.User;
        req.actorId = caller === 'participant' ? 'owner-1' : 'other-1';
      }
      next();
    },
    filesRouter,
  );
  app.use(coreErrorHandler);
  return app;
}

describe('GET /files/:id', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    mockGetSubmissionFileByFileId.mockReset();
    mockFindSubmitterSubmission.mockReset();
    mockGetFile.mockReset();

    mockGetSubmissionFileByFileId.mockImplementation(async (id: string) =>
      id === FILE_ID ? { file: FILE_RECORD, submissionId: SUBMISSION_ID } : null,
    );
    mockFindSubmitterSubmission.mockImplementation(async ({ actorId }: { actorId: string }) => {
      const stored = storedSubmission({
        role: actorId === 'owner-1' ? 'owner' : null,
      });
      return {
        ...stored,
        submission: { ...stored.submission, id: SUBMISSION_ID, workspaceId: 'ws1' },
      };
    });
    mockGetFile.mockResolvedValue({
      engineFileRef: 'memory:ref-1',
      filename: 'report.txt',
      contentType: 'text/plain',
      size: 5,
      downloadStream: Readable.from(['hello']),
    });
  });

  it.each([
    ['a real file id', FILE_ID],
    ['a made-up id', MISSING_ID],
  ])('refuses an anonymous caller on %s with 401 and no lookup', async (_label, id) => {
    const getForCallerSpy = jest.spyOn(filesService, 'getForCaller');

    const res = await request(buildApp('anonymous')).get(`/files/${id}`);

    expect(res.status).toBe(401);
    expect(res.body.code).toBe('read_denied');
    expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(getForCallerSpy).not.toHaveBeenCalled();
    expect(mockGetSubmissionFileByFileId).not.toHaveBeenCalled();
    expect(mockFindSubmitterSubmission).not.toHaveBeenCalled();
  });

  it('serves the file to a signed-in participant with no-store and X-Robots-Tag', async () => {
    const res = await request(buildApp('participant')).get(`/files/${FILE_ID}`);

    expect(res.status).toBe(200);
    expect(res.text).toBe('hello');
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
  });

  it('refuses a signed-in non-participant with 403 and X-Robots-Tag', async () => {
    const res = await request(buildApp('nonParticipant')).get(`/files/${FILE_ID}`);

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('read_denied');
    expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
  });

  it('returns 404 with X-Robots-Tag for a signed-in caller on a missing id', async () => {
    const res = await request(buildApp('participant')).get(`/files/${MISSING_ID}`);

    expect(res.status).toBe(404);
    expect(res.body.code).toBe('file_not_found');
    expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
  });
});
