jest.mock('../../../src/core/auth/idpRegistry', () => ({
  ...jest.requireActual('../../../src/core/auth/idpRegistry'),
  getIdpPlugins: jest.fn(),
}));
jest.mock('../../../src/core/services/actorIdentity', () => ({
  ...jest.requireActual('../../../src/core/services/actorIdentity'),
  resolveSignedInActor: jest.fn(),
}));
jest.mock('../../../src/core/db/repos/featureRepo', () => ({
  ...jest.requireActual('../../../src/core/db/repos/featureRepo'),
  isFeatureEnabledCached: jest.fn(),
}));
jest.mock('../../../src/core/db/repos/workspaceRepo', () => ({
  ...jest.requireActual('../../../src/core/db/repos/workspaceRepo'),
  getWorkspaceById: jest.fn(),
}));
jest.mock('../../../src/core/db/repos/membershipRepo', () => ({
  ...jest.requireActual('../../../src/core/db/repos/membershipRepo'),
  findActorMembership: jest.fn(),
}));

import { restoreAppTestEnvironment } from '../../integration/fixtures/appEnvironment';
import request from 'supertest';
import { createApp } from '../../../src/createApp';
import { meApiService } from '../../../src/core/api/me/service';
import { workspacesApiService } from '../../../src/core/api/workspaces/service';
import { getIdpPlugins } from '../../../src/core/auth/idpRegistry';
import { Features } from '../../../src/core/db/codes';
import { isFeatureEnabledCached } from '../../../src/core/db/repos/featureRepo';
import { findActorMembership } from '../../../src/core/db/repos/membershipRepo';
import { getWorkspaceById } from '../../../src/core/db/repos/workspaceRepo';
import { UnauthorizedError } from '../../../src/core/errors';
import { resolveSignedInActor } from '../../../src/core/services/actorIdentity';

const API = '/chefs/api/v1';
const WORKSPACE = '01a0dc24-1f2e-7a3b-8c4d-5e6f7a8b9c0d';

const app = createApp();

const listWorkspaces = jest.spyOn(workspacesApiService, 'list');
const createWorkspace = jest.spyOn(workspacesApiService, 'create');
const getMe = jest.spyOn(meApiService, 'get');
const patchMe = jest.spyOn(meApiService, 'patch');
const listTenants = jest.spyOn(meApiService, 'listTenants');
const readWorkspace = jest.mocked(getWorkspaceById);
const readMembership = jest.mocked(findActorMembership);

type Method = 'get' | 'post' | 'patch';
const call = (method: Method, path: string) =>
  request(app)[method](`${API}${path}`).set('Authorization', 'Bearer test');

const turnOff = (off: string) =>
  jest.mocked(isFeatureEnabledCached).mockImplementation(async (code) => code !== off);

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(getIdpPlugins).mockReturnValue([
    {
      code: 'test-idp',
      middleware: (req, _res, next) => {
        if (req.headers.authorization !== 'Bearer test') return next(new UnauthorizedError());
        req.idpPluginCode = 'test-idp';
        req.authPayload = { sub: 'u1' };
        next();
      },
      claimMapper: {
        mapPayload: () => ({
          subject: 'u1',
          providerCode: 'idir',
          profile: {},
          idpAttributes: {},
        }),
      },
    },
  ]);
  jest.mocked(resolveSignedInActor).mockResolvedValue({ actorId: 'u1', isSobaAdmin: false });
  jest.mocked(isFeatureEnabledCached).mockResolvedValue(true);
  // The workspace exists and the caller is not a member of it.
  readWorkspace.mockResolvedValue({ id: WORKSPACE } as never);
  readMembership.mockResolvedValue(null as never);
  listWorkspaces.mockResolvedValue({ items: [] } as never);
  createWorkspace.mockResolvedValue({ id: WORKSPACE } as never);
  getMe.mockResolvedValue({ actor: { id: 'u1' } } as never);
  patchMe.mockResolvedValue({ actor: { id: 'u1' } } as never);
  listTenants.mockResolvedValue({ tenants: [] });
});

afterAll(restoreAppTestEnvironment);

const memberRoutes = [
  `/workspaces/${WORKSPACE}`,
  `/workspaces/${WORKSPACE}/groups`,
  `/workspaces/${WORKSPACE}/roles`,
  `/workspaces/${WORKSPACE}/members`,
  `/workspaces/${WORKSPACE}/settings/audience`,
  `/workspaces/${WORKSPACE}/user-search/capabilities`,
  `/workspaces/${WORKSPACE}/jobs`,
  `/members?workspaceId=${WORKSPACE}`,
];

describe('with design mode on', () => {
  it('lists workspaces', async () => {
    expect((await call('get', '/workspaces')).status).toBe(200);
    expect(listWorkspaces).toHaveBeenCalledTimes(1);
  });

  it.each(memberRoutes)('GET %s checks workspace membership', async (path) => {
    expect((await call('get', path)).status).toBe(403);
    expect(readMembership).toHaveBeenCalledWith(WORKSPACE, 'u1');
  });
});

describe('with design mode off', () => {
  beforeEach(() => turnOff(Features.design_mode));

  it.each<[Method, string]>([
    ['get', '/workspaces'],
    ['post', '/workspaces'],
    ...memberRoutes.map((path): [Method, string] => ['get', path]),
  ])('%s %s answers as a missing route', async (method, path) => {
    const res = await call(method, path);
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('route_not_found');
    expect(listWorkspaces).not.toHaveBeenCalled();
    expect(createWorkspace).not.toHaveBeenCalled();
    expect(readWorkspace).not.toHaveBeenCalled();
    expect(readMembership).not.toHaveBeenCalled();
  });

  it('refuses a caller with no token before the feature check', async () => {
    const res = await request(app).get(`${API}/workspaces`);
    expect(res.status).toBe(401);
    expect(isFeatureEnabledCached).not.toHaveBeenCalled();
  });

  it("serves the caller's own account", async () => {
    const preferences = { defaultWorkspaceId: null };
    expect((await call('get', '/me')).status).toBe(200);
    expect((await call('get', '/me/tenants')).status).toBe(200);
    expect((await call('patch', '/me').send({ preferences })).status).toBe(200);
    expect(getMe).toHaveBeenCalledTimes(1);
    expect(listTenants).toHaveBeenCalledTimes(1);
    expect(patchMe).toHaveBeenCalledWith('u1', 'idir', { preferences }, false);
  });
});

it.each([
  ['on', '/unknown', ''],
  ['off', '/unknown', Features.design_mode],
  ['on', '/me/unknown', ''],
  ['off', '/me/unknown', Features.design_mode],
])('with design mode %s, %s is a missing route', async (_state, path, off) => {
  turnOff(off);
  const res = await call('get', path);
  expect(res.status).toBe(404);
  expect(res.body.code).toBe('route_not_found');
});
