import express from 'express';
import request from 'supertest';

// The real middleware resolves the form and the caller's access from the database, which these
// tests are not about. The stand-ins record what the routes ask for, resolve to a fixed form, and
// refuse a request that carries x-deny.
const mockPermissionCalls: string[][] = [];

jest.mock('../../../src/core/middleware/workspaceContext', () => ({
  workspaceFromResource: () => (req: express.Request, _res: unknown, next: () => void) => {
    req.coreContext = {
      actorId: 'actor1',
      actorDisplayLabel: 'Actor One',
      workspaceId: 'resolved-workspace',
      formId: 'resolved-form',
    } as unknown as NonNullable<typeof req.coreContext>;
    next();
  },
}));

jest.mock('../../../src/core/middleware/requireFormPermissions', () => {
  const { ForbiddenError } = jest.requireActual('../../../src/core/errors');
  return {
    requireFormPermissions: (required: readonly string[]) => {
      mockPermissionCalls.push([...required]);
      return (req: express.Request, _res: unknown, next: (err?: unknown) => void) =>
        next(req.get('x-deny') ? new ForbiddenError('Insufficient form permissions') : undefined);
    },
  };
});

jest.mock('../../../src/core/db/repos/formPermissionsRepo', () => ({
  addFormMember: jest.fn(),
  getFormPermissionsMember: jest.fn(),
  listFormGroupChoices: jest.fn(),
  listFormPermissions: jest.fn(),
  patchFormMemberGroups: jest.fn(),
}));

import { coreErrorHandler } from '../../../src/core/middleware/errorHandler';
import { Permissions } from '../../../src/core/db/codes';
import {
  addFormMember,
  getFormPermissionsMember,
  listFormGroupChoices,
  listFormPermissions,
  patchFormMemberGroups,
} from '../../../src/core/db/repos/formPermissionsRepo';
import { formPermissionsRouter } from '../../../src/features/form-permissions';

const FORM = '01a0dc24-1f2e-7a3b-8c4d-5e6f7a8b9c0f';
const BASE = `/forms/${FORM}/permissions`;
const MEMBERSHIP = '01a0dc24-1f2e-7a3b-8c4d-5e6f7a8b9c03';
const GROUP_ID = '01a0dc24-1f2e-7a3b-8c4d-5e6f7a8b9c01';
const USER_ID = '01a0dc24-1f2e-7a3b-8c4d-5e6f7a8b9c02';
const MEMBER = {
  membershipId: MEMBERSHIP,
  userId: USER_ID,
  displayLabel: 'Ana',
  email: null,
  groups: [{ id: GROUP_ID, name: 'Reviewers', source: 'added' }],
};
const RESOLVED = { workspaceId: 'resolved-workspace', formId: 'resolved-form' };

const app = express();
app.use(express.json());
app.use('/forms/:id/permissions', formPermissionsRouter);
app.use(coreErrorHandler);

describe('form permissions routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(listFormPermissions).mockResolvedValue({ items: [MEMBER], total: 1 } as never);
    jest.mocked(getFormPermissionsMember).mockResolvedValue(MEMBER as never);
    jest.mocked(addFormMember).mockResolvedValue(MEMBERSHIP);
    jest.mocked(patchFormMemberGroups).mockResolvedValue(undefined);
  });

  it('needs every permission on the form', () => {
    expect(mockPermissionCalls.length).toBeGreaterThan(0);
    for (const required of mockPermissionCalls) expect(required).toEqual([Permissions.all]);
  });

  it('refuses every read and write without it', async () => {
    const calls = [
      request(app).get(BASE),
      request(app).get(`${BASE}/groups`),
      request(app).get(`${BASE}/${MEMBERSHIP}`),
      request(app)
        .post(BASE)
        .send({ userId: USER_ID, groupIds: [GROUP_ID] }),
      request(app)
        .patch(`${BASE}/${MEMBERSHIP}/groups`)
        .send({ add: [GROUP_ID], remove: [] }),
    ];
    for (const call of calls) expect((await call.set('x-deny', '1')).status).toBe(403);
    expect(listFormPermissions).not.toHaveBeenCalled();
    expect(addFormMember).not.toHaveBeenCalled();
    expect(patchFormMemberGroups).not.toHaveBeenCalled();
  });

  it('lists the resolved form, first page by name, with a trimmed search', async () => {
    const res = await request(app).get(`${BASE}?q=%20review%20`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      items: [MEMBER],
      page: { offset: 0, limit: 20, total: 1 },
      filters: { q: 'review' },
      sort: 'displayLabel:asc',
    });
    expect(listFormPermissions).toHaveBeenCalledWith(
      expect.objectContaining({ ...RESOLVED, offset: 0, limit: 20, q: 'review' }),
    );
  });

  it("offers the form's workspace groups to choose from", async () => {
    const choices = { items: [{ id: GROUP_ID, name: 'Reviewers' }], truncated: false };
    jest.mocked(listFormGroupChoices).mockResolvedValue(choices);

    const res = await request(app).get(`${BASE}/groups`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual(choices);
    expect(listFormGroupChoices).toHaveBeenCalledWith('resolved-workspace', 500, 'en');
  });

  it('answers 404 for a member who is not active in the workspace', async () => {
    jest.mocked(getFormPermissionsMember).mockResolvedValue(null);

    expect((await request(app).get(`${BASE}/${MEMBERSHIP}`)).status).toBe(404);
  });

  it('adds with the ids in lower case and answers the member', async () => {
    const res = await request(app)
      .post(BASE)
      .send({ userId: USER_ID.toUpperCase(), groupIds: [GROUP_ID.toUpperCase()] });

    expect(res.status).toBe(201);
    expect(res.body).toEqual(MEMBER);
    expect(addFormMember).toHaveBeenCalledWith({
      ...RESOLVED,
      userId: USER_ID,
      groupIds: [GROUP_ID],
      actorId: 'actor1',
      displayLabel: 'Actor One',
    });
  });

  it('refuses an add with no group', async () => {
    const res = await request(app).post(BASE).send({ userId: USER_ID, groupIds: [] });

    expect(res.status).toBe(400);
    expect(addFormMember).not.toHaveBeenCalled();
  });

  it('patches group additions and removals on the form, normalizing ids to lower case', async () => {
    const OTHER_GROUP = '01a0dc24-1f2e-7a3b-8c4d-5e6f7a8b9c99';
    const res = await request(app)
      .patch(`${BASE}/${MEMBERSHIP}/groups`)
      .send({ add: [GROUP_ID.toUpperCase()], remove: [OTHER_GROUP.toUpperCase()] });

    expect(res.status).toBe(200);
    expect(patchFormMemberGroups).toHaveBeenCalledWith({
      ...RESOLVED,
      membershipId: MEMBERSHIP,
      add: [GROUP_ID],
      remove: [OTHER_GROUP],
      displayLabel: 'Actor One',
    });
  });

  it('refuses a patch that lists the same group in both add and remove', async () => {
    const res = await request(app)
      .patch(`${BASE}/${MEMBERSHIP}/groups`)
      .send({ add: [GROUP_ID], remove: [GROUP_ID.toUpperCase()] });

    expect(res.status).toBe(400);
    expect(patchFormMemberGroups).not.toHaveBeenCalled();
  });

  it('refuses a membership id that is not a uuid', async () => {
    const res = await request(app).patch(`${BASE}/not-an-id/groups`).send({ add: [], remove: [] });

    expect(res.status).toBe(400);
    expect(patchFormMemberGroups).not.toHaveBeenCalled();
  });
});
