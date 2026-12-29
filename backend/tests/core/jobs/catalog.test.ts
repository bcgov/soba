import { getJobRegistry } from '../../../src/core/jobs/catalog';

jest.mock('../../../src/core/db/client', () => ({ db: {}, quietDb: {} }));

describe('getJobRegistry', () => {
  it('registers every job type and action step with the features it requires', () => {
    const registry = getJobRegistry();
    const types = [...registry.typesIn('light'), ...registry.typesIn('heavy')];
    expect(
      Object.fromEntries(types.map((type) => [type, registry.require(type).requiredFeatures])),
    ).toEqual({
      'submission.submitted': [],
      'submission.status-changed': [],
      'submission.status-email': ['notifications'],
      'submission.email-copy': ['confirmation-screen', 'notifications'],
      'submission-export': ['submission-export', 'design-mode'],
      'post-submission-log': ['post-submission'],
      'post-submission-email-addresses': [
        'post-submission',
        'post-submission-email',
        'notifications',
      ],
      'post-submission-email-package': [
        'post-submission',
        'post-submission-email-package',
        'document-generation',
        'templates',
      ],
      // Sends a package already built, so it runs without document generation.
      'post-submission-email-package:email': [
        'post-submission',
        'post-submission-email-package',
        'notifications',
      ],
    });
  });
});
