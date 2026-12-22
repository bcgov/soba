jest.mock('../../../src/core/db/repos/workspaceCredentialRepo', () => ({
  findActiveApiCredential: jest.fn(),
}));
jest.mock('../../../src/core/services/featureAvailabilityService', () => ({
  isFeatureAvailable: jest.fn(),
}));
jest.mock('../../../src/core/integrations/credential-issuer/CredentialIssuerRegistry', () => ({
  resolveDefaultCredentialIssuerCode: () => 'aps',
}));
jest.mock('jwks-rsa', () => {
  const actual = jest.requireActual<typeof import('jwks-rsa')>('jwks-rsa');
  return {
    __esModule: true,
    default: Object.assign(jest.fn(), { expressJwtSecret: actual.expressJwtSecret }),
  };
});

import { restoreAppTestEnvironment } from '../fixtures/appEnvironment';
import { credentialFixture } from '../fixtures/data';
import { gatewayJwtFixture } from '../fixtures/gatewayJwt';
import type { Express } from 'express';
import request from 'supertest';
import jwksRsa from 'jwks-rsa';
import { findActiveApiCredential } from '../../../src/core/db/repos/workspaceCredentialRepo';
import { isFeatureAvailable } from '../../../src/core/services/featureAvailabilityService';

const settings = {
  INTEGRATION_GATEWAY_ISSUER: 'https://limit.example.test',
  INTEGRATION_GATEWAY_JWKS_URI: 'https://limit.example.test/certs',
  INTEGRATION_GATEWAY_AUDIENCE: 'integration-limit-test',
  INTEGRATION_GATEWAY_CLIENT_ID_CLAIM: 'consumername',
  RATE_LIMIT_PUBLIC_MAX: '3',
  // Gives each test its own address, and so its own count.
  TRUST_PROXY_HOPS: '1',
};
const original = Object.fromEntries(Object.keys(settings).map((key) => [key, process.env[key]]));
const gateway = gatewayJwtFixture(
  settings.INTEGRATION_GATEWAY_ISSUER,
  settings.INTEGRATION_GATEWAY_AUDIENCE,
  'client',
);
const getSigningKey = jest.fn();
const keyFound = async () => ({ getPublicKey: () => gateway.publicKey });
let app: Express;

const me = async (address: string, gatewayJwt: string) => {
  const response = await request(app)
    .get('/chefs/api/integrations/v2/me')
    .set('X-Forwarded-For', address)
    .set('GW-JWT', gatewayJwt);
  return response.status;
};
const signed = (consumername = 'client') => gateway.sign({ consumername });

beforeAll(async () => {
  Object.assign(process.env, settings);
  // The limiters read their settings when their module loads, so it loads after they are set.
  const { createIntegrationApp } = await import('../../../src/integration/createIntegrationApp');
  app = createIntegrationApp();
});
beforeEach(() => {
  jest.mocked(jwksRsa).mockReturnValue({ getSigningKey } as unknown as ReturnType<typeof jwksRsa>);
  getSigningKey.mockImplementation(keyFound);
  jest.mocked(findActiveApiCredential).mockResolvedValue(credentialFixture());
  jest.mocked(isFeatureAvailable).mockResolvedValue(true);
});
afterAll(() => {
  restoreAppTestEnvironment();
  for (const [key, value] of Object.entries(original)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe('Requests that fail gateway verification', () => {
  it('are limited per address without blocking requests the gateway signed', async () => {
    const statuses = [];
    for (let i = 0; i < 5; i += 1) statuses.push(await me('192.0.2.1', 'not-a-token'));
    expect(statuses).toEqual([401, 401, 401, 429, 429]);
    expect(await me('192.0.2.1', signed())).toBe(200);
    expect(await me('192.0.2.1', 'not-a-token')).toBe(429);
    expect(await me('192.0.2.2', 'not-a-token')).toBe(401);
  });

  it('do not block signed requests once the signing keys can be read again', async () => {
    getSigningKey.mockRejectedValue(new Error('unreachable'));
    const statuses = [];
    for (let i = 0; i < 4; i += 1) statuses.push(await me('192.0.2.3', signed()));
    expect(statuses).toEqual([503, 503, 503, 429]);
    getSigningKey.mockImplementation(keyFound);
    expect(await me('192.0.2.3', signed())).toBe(200);
  });

  it('leave signed requests uncounted while those are still in progress', async () => {
    getSigningKey.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 200));
      return keyFound();
    });
    const statuses = await Promise.all(
      Array.from({ length: 6 }, (_, i) => me('192.0.2.4', signed(`client-${i}`))),
    );
    expect(statuses).toEqual(Array(6).fill(200));
  });
});
