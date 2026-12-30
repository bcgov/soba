jest.mock('../../src/core/db/client', () => ({ db: {}, quietDb: {} }));
// The real gates, recorded so the test can read the codes the routes create them with.
jest.mock('../../src/core/middleware/requireFeature', () => ({
  requireFeature: jest.fn(
    jest.requireActual('../../src/core/middleware/requireFeature').requireFeature,
  ),
}));
jest.mock('../../src/core/middleware/requireFeatureAvailable', () => ({
  requireFeatureAvailable: jest.fn(
    jest.requireActual('../../src/core/middleware/requireFeatureAvailable').requireFeatureAvailable,
  ),
}));

import { restoreAppTestEnvironment } from '../integration/fixtures/appEnvironment';
import { createApp } from '../../src/createApp';
import { Features, type FeatureCode } from '../../src/core/db/codes';
import { getFeatureGatedPluginCodes } from '../../src/core/integrations/plugins/PluginRegistry';
import { getJobRegistry } from '../../src/core/jobs/catalog';
import { requireFeature } from '../../src/core/middleware/requireFeature';
import { requireFeatureAvailable } from '../../src/core/middleware/requireFeatureAvailable';

afterAll(restoreAppTestEnvironment);

/** Features a service checks itself, each with the file that checks it. */
const CHECKED_IN_A_SERVICE: Partial<Record<FeatureCode, string>> = {
  [Features.antivirus]: 'core/services/scanUpload.ts',
  [Features.turnstile]: 'features/turnstile/policy.ts',
  [Features.notifications]: 'features/notifications/service.ts',
  [Features.dev_data]: 'features/dev-data/guard.ts',
};

/** Includes the settings modules' features: the form settings routes gate each module that has one. */
function routeFeatures(): string[] {
  createApp();
  return [
    ...jest.mocked(requireFeature).mock.calls,
    ...jest.mocked(requireFeatureAvailable).mock.calls,
  ].map(([code]) => code);
}

function jobFeatures(): string[] {
  const registry = getJobRegistry();
  return [...registry.typesIn('light'), ...registry.typesIn('heavy')].flatMap(
    (type) => registry.require(type).requiredFeatures,
  );
}

describe('Features', () => {
  it('are each declared by a route, a job, a plugin or a service', () => {
    const declared = new Set<string>([
      ...routeFeatures(),
      ...jobFeatures(),
      ...getFeatureGatedPluginCodes().map(({ featureCode }) => featureCode),
      ...Object.keys(CHECKED_IN_A_SERVICE),
    ]);
    expect(Object.values(Features).filter((code) => !declared.has(code))).toEqual([]);
  });
});
