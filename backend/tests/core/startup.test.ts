import { createApp } from '../../src/createApp';

jest.mock('../../src/createApp', () => ({ createApp: jest.fn() }));
jest.mock('../../src/integration/createIntegrationApp', () => ({
  createIntegrationApp: jest.fn(),
}));

afterEach(() => {
  delete process.env.FORM_ENGINE_SWEEP_GRACE_MS;
});

it('refuses to start with a sweep grace period under 15 minutes, before it serves', async () => {
  process.env.FORM_ENGINE_SWEEP_GRACE_MS = '899999';

  await expect(import('../../src/app')).rejects.toThrow(/^FORM_ENGINE_SWEEP_GRACE_MS must be/);

  expect(createApp).not.toHaveBeenCalled();
});
