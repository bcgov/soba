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
jest.mock('../../../src/core/db/repos/submitterSubmissionRepo', () => ({
  ...jest.requireActual('../../../src/core/db/repos/submitterSubmissionRepo'),
  findSubmitterSubmission: jest.fn(),
}));
jest.mock('../../../src/core/db/repos/submissionRepo', () => ({
  ...jest.requireActual('../../../src/core/db/repos/submissionRepo'),
  getSubmissionRevisionById: jest.fn(),
}));

import { restoreAppTestEnvironment } from '../../integration/fixtures/appEnvironment';
import request from 'supertest';
import { createApp } from '../../../src/createApp';
import { getIdpPlugins, type IdpPluginInstance } from '../../../src/core/auth/idpRegistry';
import { submissionsApiService } from '../../../src/core/container';
import { isFeatureEnabledCached } from '../../../src/core/db/repos/featureRepo';
import { getSubmissionRevisionById } from '../../../src/core/db/repos/submissionRepo';
import { findSubmitterSubmission } from '../../../src/core/db/repos/submitterSubmissionRepo';
import { ForbiddenError, UnauthorizedError } from '../../../src/core/errors';
import { resolveSignedInActor } from '../../../src/core/services/actorIdentity';
import { documentGenerationService } from '../../../src/features/document-generation/service';
import { storedSubmission } from './submit/storedSubmission';

const API = '/chefs/api/v1';
const SUBMIT_LIMIT = 64 * 1024;
const STAFF_LIMIT = 128 * 1024;
const SUBMISSION = '01a12d03-75a8-73bc-a106-ce3787ee9a1e';
const revisionId = '01a12d03-761e-70a8-9eb2-b5113a6cb3e5';
const baseRevisionId = '01a12d03-7640-748f-b008-2c331de67244';
const templateId = '01a0dc26-a35e-75c4-bff6-4cdaa9b2b274';

// Accepts one token, in place of an identity provider that would verify a signature.
const testIdp: IdpPluginInstance = {
  code: 'test-idp',
  middleware: (req, _res, next) => {
    if (req.headers.authorization !== 'Bearer test') return next(new UnauthorizedError());
    req.idpPluginCode = 'test-idp';
    req.authPayload = { sub: 'u1' };
    next();
  },
  claimMapper: {
    mapPayload: () => ({ subject: 'u1', providerCode: 'idir', profile: {}, idpAttributes: {} }),
  },
};

const limits = { HTTP_SUBMIT_JSON_BODY_LIMIT: '64kb', HTTP_JSON_BODY_LIMIT: '128kb' };
const original = Object.fromEntries(Object.keys(limits).map((key) => [key, process.env[key]]));
Object.assign(process.env, limits);
const app = createApp();

const save = jest.spyOn(submissionsApiService, 'save');
const submit = jest.spyOn(submissionsApiService, 'submit');
const print = jest.spyOn(documentGenerationService, 'print');
const readSubmission = jest.mocked(findSubmitterSubmission);

const signIn = ({ isSobaAdmin }: { isSobaAdmin: boolean }) =>
  jest.mocked(resolveSignedInActor).mockResolvedValue({ actorId: 'u1', isSobaAdmin });

const post = (path: string, body: string, token: string | null = 'test') => {
  const call = request(app).post(`${API}${path}`).set('Content-Type', 'application/json');
  if (token) call.set('Authorization', `Bearer ${token}`);
  return call.send(body);
};

/** `body` as JSON of exactly `bytes`, filled out with text under `data.fill`. */
const sized = (body: { data: object }, bytes: number) => {
  const fit = (fill: string) => JSON.stringify({ ...body, data: { ...body.data, fill } });
  return fit('x'.repeat(bytes - fit('').length));
};

/** `body` nested `levels` deep in all: itself, its `data`, then arrays. */
const nested = (body: { data: object }, levels: number) => {
  const arrays = levels - 2;
  return JSON.stringify({ ...body, data: { deep: 0 } }).replace(
    '"deep":0',
    `"deep":${'['.repeat(arrays)}${']'.repeat(arrays)}`,
  );
};

/** `body` holding `values` in all: its own fields, the one in its `data`, then that list's rows. */
const withValues = (body: { data: object }, values: number) => {
  const rows = values - Object.keys(body).length - 1;
  return JSON.stringify({ ...body, data: { rows: Array(rows).fill(1) } });
};

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(getIdpPlugins).mockReturnValue([testIdp]);
  signIn({ isSobaAdmin: false });
  jest.mocked(isFeatureEnabledCached).mockResolvedValue(true);
  jest.mocked(getSubmissionRevisionById).mockResolvedValue(null);
  readSubmission.mockResolvedValue(storedSubmission());
  save.mockResolvedValue({ id: SUBMISSION } as never);
  submit.mockResolvedValue({ id: SUBMISSION } as never);
  print.mockResolvedValue({
    status: 'ok',
    code: 'cdogs-v2',
    data: Buffer.from('doc'),
    contentType: 'application/pdf',
  } as never);
});

afterAll(() => {
  restoreAppTestEnvironment();
  for (const [key, value] of Object.entries(original)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe.each([
  ['saving', 'save', { data: {}, revisionId, baseRevisionId }],
  ['submitting', 'submit', { data: {}, revisionId, baseRevisionId }],
  ['printing', 'print', { data: {}, templateId }],
])('a submitter %s', (_label, action, body) => {
  const path = `/submit/submissions/${SUBMISSION}/${action}`;
  const handled = () => save.mock.calls.length + submit.mock.calls.length + print.mock.calls.length;

  it.each([
    ['at the size limit', sized(body, SUBMIT_LIMIT)],
    ['64 levels deep', nested(body, 64)],
    ['with 30,000 values', withValues(body, 30_000)],
  ])('is accepted %s', async (_label, json) => {
    const res = await post(path, json);
    expect(res.status).toBe(200);
    expect(handled()).toBe(1);
  });

  it.each([
    ['one byte over the limit', sized(body, SUBMIT_LIMIT + 1), 413, 'request_too_large'],
    ['65 levels deep', nested(body, 65), 400, 'request_invalid'],
    ['with 30,001 values', withValues(body, 30_001), 413, 'request_too_large'],
    ['not valid JSON', '"call 250-555-0199"', 400, 'request_invalid'],
  ])('is refused %s, with nothing read or written', async (_label, json, status, code) => {
    const res = await post(path, json);
    expect(res.status).toBe(status);
    expect(res.body).toEqual({ error: expect.any(String), code });
    expect(res.text).not.toContain('250-555-0199');
    expect(readSubmission).not.toHaveBeenCalled();
    expect(handled()).toBe(0);
  });
});

// These bodies fail each route's own validation, which only runs once the body has been read.
describe.each([
  ['design', '/design/forms/normalize'],
  ['admin', '/admin/soba-admins'],
  ['core', '/workspaces'],
])('a staff request to %s', (_label, path) => {
  const sendBytes = (bytes: number) => {
    const fit = (fill: string) => JSON.stringify({ fill });
    return post(path, fit('x'.repeat(bytes - fit('').length)));
  };
  beforeEach(() => signIn({ isSobaAdmin: true }));

  it('is read up to the staff limit, past the submit limit', async () => {
    const res = await sendBytes(STAFF_LIMIT);
    expect(res.status).toBe(400);
    expect(res.body.code).not.toBe('request_too_large');
  });

  it('is read past the number of values a submit may hold', async () => {
    const res = await post(path, withValues({ data: {} }, 30_001));
    expect(res.status).toBe(400);
    expect(res.body.code).not.toBe('request_too_large');
  });

  it('is refused one byte over the staff limit', async () => {
    const res = await sendBytes(STAFF_LIMIT + 1);
    expect(res.status).toBe(413);
    expect(res.body.code).toBe('request_too_large');
  });
});

// With the installed identity providers. A parser that ran first would answer 400 to the malformed
// body and 413 to the large one.
describe('a request refused by authentication', () => {
  beforeEach(() =>
    jest
      .mocked(getIdpPlugins)
      .mockImplementation(
        jest.requireActual<typeof import('../../../src/core/auth/idpRegistry')>(
          '../../../src/core/auth/idpRegistry',
        ).getIdpPlugins,
      ),
  );

  it.each([
    ['submit', '/submit/submissions', 'a bad token', 'not-a-jwt'],
    ['design', '/design/forms', 'no token', null],
    ['design', '/design/forms', 'a bad token', 'not-a-jwt'],
    ['admin', '/admin/soba-admins', 'no token', null],
    ['core', '/workspaces', 'no token', null],
  ])('gets 401 on %s %s with %s, its body unread', async (_surface, path, _label, token) => {
    const malformed = await post(path, '{"name": call 250-555-0199', token);
    expect(malformed.status).toBe(401);
    expect(malformed.body.code).toBe('unauthenticated');
    expect(malformed.text).not.toContain('250-555-0199');

    const large = await post(path, sized({ data: {} }, STAFF_LIMIT + 1), token);
    expect(large.status).toBe(401);
  });
});

// A parser that ran before the check would answer 400.
describe('malformed JSON with a valid token', () => {
  it.each([
    ['submit', '/submit/submissions'],
    ['design', '/design/forms'],
    ['admin', '/admin/soba-admins'],
    ['core', '/workspaces'],
  ])('gets 403 on %s when the caller cannot be resolved', async (_label, path) => {
    jest.mocked(resolveSignedInActor).mockRejectedValue(new ForbiddenError());
    expect((await post(path, '{')).status).toBe(403);
  });

  it.each([
    ['submit', '/submit/submissions'],
    ['design', '/design/forms'],
    ['core', '/workspaces'],
  ])('gets 404 on %s while its feature is off', async (_label, path) => {
    jest.mocked(isFeatureEnabledCached).mockResolvedValue(false);
    expect((await post(path, '{')).status).toBe(404);
  });

  it('gets 403 on admin without the admin role', async () => {
    expect((await post('/admin/soba-admins', '{')).status).toBe(403);
  });
});

describe('startup', () => {
  it.each(Object.keys(limits))('refuses an invalid %s', (key) => {
    const before = process.env[key];
    process.env[key] = '2Mi';
    try {
      expect(() => createApp()).toThrow(key);
    } finally {
      process.env[key] = before;
    }
  });
});
