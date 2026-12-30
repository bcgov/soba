import { env } from '../../../src/core/config/env';
import {
  HttpClient,
  HttpClientError,
  HttpClientTimeoutError,
} from '../../../src/core/http/httpClient';
import { log } from '../../../src/core/logging';
import { verifyTurnstileToken } from '../../../src/features/turnstile/siteverify';

const settings = {
  siteKey: 'site',
  secretKey: 'PRIVATE_KEY',
  hostnames: ['example.com'],
  allowTestKeys: false,
  verifyTimeoutMs: 5000,
  protectedProviders: ['public'],
};
const input = { token: 'PRIVATE_TOKEN', formId: 'FORM', submissionId: 'id' };
const success = {
  success: true,
  hostname: 'Sub.Example.com',
  action: 'soba_open',
  cdata: 'form',
  challenge_ts: '2026-12-01T12:00:00Z',
};
const unavailable = { code: 'turnstile_unavailable', statusCode: 503 };
const failed = { code: 'turnstile_failed', statusCode: 403 };
const response = (body: unknown) => ({ data: Buffer.from(JSON.stringify(body)) });
function setup(overrides: Partial<typeof settings> = {}) {
  jest.spyOn(env, 'getTurnstileSettings').mockReturnValue({ ...settings, ...overrides });
  jest.spyOn(env, 'isDevelopment').mockReturnValue(false);
  return jest.spyOn(HttpClient.prototype, 'postJsonForBinary').mockResolvedValue(response(success));
}
beforeEach(() => {
  jest.spyOn(log, 'warn').mockImplementation(() => {});
  jest.spyOn(log, 'error').mockImplementation(() => {});
});
afterEach(() => {
  const logs = JSON.stringify([
    jest.mocked(log.warn).mock.calls,
    jest.mocked(log.error).mock.calls,
  ]);
  jest.restoreAllMocks();
  expect(logs).not.toMatch(/PRIVATE/);
});
it('binds verification to an open and returns only a digest and expiry', async () => {
  const post = setup();
  const proof = await verifyTurnstileToken(input);
  expect(post).toHaveBeenCalledWith('/turnstile/v0/siteverify', {
    secret: settings.secretKey,
    response: input.token,
    idempotency_key: input.submissionId,
  });
  expect(proof).toEqual({
    tokenId: expect.stringMatching(/^[a-f0-9]{64}$/),
    expiresAt: new Date('2026-12-01T12:05:00Z'),
  });
  expect((await verifyTurnstileToken({ ...input, submissionId: 'other' })).tokenId).toBe(
    proof.tokenId,
  );
});
it.each([
  { success: false },
  { action: 'other' },
  { cdata: 'different' },
  { hostname: 'evil-example.com' },
  { hostname: 'example.com.evil' },
])('rejects %j and sanitizes logs', async (mismatch) => {
  setup().mockResolvedValue(
    response({
      ...success,
      ...mismatch,
      'error-codes': ['invalid-input-response', input.token, settings.secretKey, 12],
    }),
  );
  await expect(verifyTurnstileToken(input)).rejects.toMatchObject(failed);
  expect(log.warn).toHaveBeenCalledWith(
    expect.objectContaining({ errorCodes: ['invalid-input-response'] }),
    expect.any(String),
  );
});
it.each(['', 'x'.repeat(2049)])('rejects invalid token %# locally', async (token) => {
  const post = setup();
  await expect(verifyTurnstileToken({ ...input, token })).rejects.toMatchObject(failed);
  expect(post).not.toHaveBeenCalled();
});
it.each([
  new HttpClientError(500, 'failed', input.token, 'url'),
  new HttpClientTimeoutError('url', 100, 100),
])('maps transport failure %# to 503', async (error) => {
  setup().mockRejectedValue(error);
  await expect(verifyTurnstileToken(input)).rejects.toMatchObject(unavailable);
});
it('handles malformed JSON', async () => {
  setup().mockResolvedValue({ data: Buffer.from(input.token) });
  await expect(verifyTurnstileToken(input)).rejects.toMatchObject(unavailable);
});
const secretKey = '1x0000000000000000000000000000000AA';
it.each([{ siteKey: '' }, { secretKey: '' }, { hostnames: [] }, { secretKey }])(
  'fails closed for invalid settings %#',
  async (overrides) => {
    const post = setup(overrides);
    await expect(verifyTurnstileToken(input)).rejects.toMatchObject(unavailable);
    expect(post).not.toHaveBeenCalled();
  },
);
it('allows the dummy token once per submission with opted-in test keys', async () => {
  const post = setup({ secretKey, allowTestKeys: true }).mockResolvedValue(
    response({ success: true }),
  );
  const first = await verifyTurnstileToken(input);
  expect((await verifyTurnstileToken({ ...input, submissionId: 'other' })).tokenId).not.toBe(
    first.tokenId,
  );
  post.mockResolvedValue(response({ success: false }));
  await expect(verifyTurnstileToken(input)).rejects.toMatchObject(failed);
});
