jest.mock('../../../src/core/services/featureAvailabilityService', () => ({
  isFeatureAvailable: jest.fn(),
}));

import { CONFIRMATION_SCREEN_FEATURE } from '@soba/lib';
import { Features } from '../../../src/core/db/codes';
import { isFeatureAvailable } from '../../../src/core/services/featureAvailabilityService';
import { isConfirmationScreenAvailable } from '../../../src/features/form-settings/confirmation/availability';

const mockFeature = jest.mocked(isFeatureAvailable);
const scope = { workspaceId: 'ws1', formId: 'f1' };
const featureOff = (code: string) =>
  mockFeature.mockImplementation((feature) => Promise.resolve(feature !== code));

beforeEach(() => {
  jest.resetAllMocks();
  mockFeature.mockResolvedValue(true);
});

it('names a valid backend feature codes', () => {
  const codes = new Set<string>(Object.values(Features));
  expect(codes.has(CONFIRMATION_SCREEN_FEATURE)).toBe(true);
});

it('returns true when confirmation-screen is enabled', async () => {
  mockFeature.mockResolvedValue(true);

  await expect(isConfirmationScreenAvailable(scope)).resolves.toBe(true);
  expect(mockFeature).toHaveBeenCalledWith(CONFIRMATION_SCREEN_FEATURE, scope);
  expect(mockFeature).toHaveBeenCalledTimes(1);
});

it('returns false when confirmation-screen is disabled', async () => {
  featureOff(CONFIRMATION_SCREEN_FEATURE);

  await expect(isConfirmationScreenAvailable(scope)).resolves.toBe(false);
  expect(mockFeature).toHaveBeenCalledWith(CONFIRMATION_SCREEN_FEATURE, scope);
  expect(mockFeature).toHaveBeenCalledTimes(1);
});
