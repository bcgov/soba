import express from 'express';
import request from 'supertest';

// The real middleware resolves workspaces and permissions from the database, which these tests are
// not about.
jest.mock('../../../../src/core/middleware/requireFormPermissions', () => ({
  requireFormPermissions:
    () => (_req: express.Request, _res: express.Response, next: express.NextFunction) =>
      next(),
}));

jest.mock('../../../../src/core/middleware/workspaceContext', () => {
  const setContext = (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    req.coreContext = {
      workspaceId: 'ws1',
      actorId: 'user-1',
      actorDisplayLabel: 'Pat',
    } as NonNullable<typeof req.coreContext>;
    next();
  };
  return {
    workspaceFromBody: setContext,
    workspaceFromQuery: setContext,
    workspaceListScope: () => setContext,
    workspaceFromResource: () => setContext,
  };
});

// The real API service over a stubbed form service, so what reaches the form service is checked.
const mockUpdate = jest.fn();
jest.mock('../../../../src/core/container', () => {
  const { createFormsApiService } = jest.requireActual(
    '../../../../src/core/api/forms/serviceFactory',
  );
  return {
    formsApiService: createFormsApiService(
      { update: (...args: unknown[]) => mockUpdate(...args) },
      {},
    ),
  };
});

import { designFormsRouter } from '../../../../src/core/api/forms/route';
import { coreErrorHandler } from '../../../../src/core/middleware/errorHandler';

const FORM_ID = '01a11400-0000-7000-8000-000000000001';

const FORM = {
  id: FORM_ID,
  workspaceId: 'ws1',
  formEngineCode: 'formio-v5',
  name: 'Permit',
  description: null,
  org: 'CITZ',
  useCase: 'other',
  status: 'active',
  createdAt: new Date('2026-12-01T00:00:00.000Z'),
  updatedAt: new Date('2026-12-02T00:00:00.000Z'),
  createdBy: 'Pat',
  updatedBy: 'Pat',
  deletedAt: null,
  deletedBy: null,
};

const app = express();
app.use(express.json());
app.use(designFormsRouter);
app.use(coreErrorHandler);

const patchForm = (body: object) => request(app).patch(`/forms/${FORM_ID}`).send(body);

beforeEach(() => {
  mockUpdate.mockReset().mockResolvedValue(FORM);
});

describe('PATCH /forms/:id', () => {
  it('passes the fields it accepts to the form service', async () => {
    const fields = { name: 'Permit', description: null, org: 'CITZ', useCase: 'other' };
    const res = await patchForm(fields);
    expect(res.status).toBe(200);
    expect(mockUpdate).toHaveBeenCalledWith({
      workspaceId: 'ws1',
      actorId: 'user-1',
      actorDisplayLabel: 'Pat',
      formId: FORM_ID,
      ...fields,
    });
  });

  it('answers 200 to a status and does not pass it on', async () => {
    const res = await patchForm({ status: 'deleted' });
    expect(res.status).toBe(200);
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    expect(mockUpdate.mock.calls[0][0]).not.toHaveProperty('status');
  });

  it('answers 404 when the form is gone', async () => {
    mockUpdate.mockResolvedValue(null);
    const res = await patchForm({ name: 'Permit' });
    expect(res.status).toBe(404);
  });
});
