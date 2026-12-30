import { env, createEnvReader } from '../../../src/core/config/env';
import { isFeatureAvailable } from '../../../src/core/services/featureAvailabilityService';
import { isTurnstileRequired } from '../../../src/features/turnstile/policy';
jest.mock('../../../src/core/services/featureAvailabilityService');
const form = { workspaceId: 'ws', id: 'form' };
afterEach(() => {
  jest.restoreAllMocks();
});
it.each([null, 'public', 'idir', 'bceidbusiness'])(
  'checks the provider and feature for %s',
  async (idpCode) => {
    const caller = { idpCode };
    const settings = jest
      .spyOn(env, 'getTurnstileSettings')
      .mockReturnValue(createEnvReader({}).getTurnstileSettings());
    jest.mocked(isFeatureAvailable).mockResolvedValue(false);
    expect(await isTurnstileRequired(caller, form)).toBe(false);
    jest.mocked(isFeatureAvailable).mockResolvedValue(true);
    expect(await isTurnstileRequired(caller, form)).toBe(idpCode === null || idpCode === 'public');
    settings.mockReturnValue(
      createEnvReader({
        TURNSTILE_PROTECTED_PROVIDERS: 'public,bceidbusiness',
      }).getTurnstileSettings(),
    );
    expect(await isTurnstileRequired(caller, form)).toBe(idpCode !== 'idir');
  },
);
