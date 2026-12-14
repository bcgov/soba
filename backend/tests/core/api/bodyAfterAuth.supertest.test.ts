import { restoreAppTestEnvironment } from '../../integration/fixtures/appEnvironment';
import request from 'supertest';
import { createApp } from '../../../src/createApp';

const API = '/chefs/api/v1';
const MALFORMED = '{"name": call 250-555-0199';
const app = createApp();

afterAll(restoreAppTestEnvironment);

const post = (path: string, body: string, token?: string) => {
  const call = request(app).post(`${API}${path}`).set('Content-Type', 'application/json');
  if (token) call.set('Authorization', `Bearer ${token}`);
  return call.send(body);
};

// A parser that ran first would answer 400 to the malformed body and 413 to the large one.
describe('a request refused by authentication', () => {
  const cases = [
    ['submit', '/submit/submissions', 'a bad token', 'not-a-jwt'],
    ['design', '/design/forms', 'no token', undefined],
    ['design', '/design/forms', 'a bad token', 'not-a-jwt'],
    ['admin', '/admin/soba-admins', 'no token', undefined],
    ['core', '/workspaces', 'no token', undefined],
  ] as const;

  it.each(cases)('gets 401 on %s %s with %s, its body unread', async (_s, path, _l, token) => {
    const malformed = await post(path, MALFORMED, token);
    expect(malformed.status).toBe(401);
    expect(malformed.body.code).toBe('unauthenticated');
    expect(malformed.text).not.toContain('250-555-0199');

    const large = await post(path, JSON.stringify({ a: 'x'.repeat(11 * 1024 * 1024) }), token);
    expect(large.status).toBe(401);
  });
});
