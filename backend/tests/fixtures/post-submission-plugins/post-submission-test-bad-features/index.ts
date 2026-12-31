import { z } from 'zod';

// Refused at discovery: its job requires a feature that does not exist.
export const postSubmissionActionPluginDefinition = {
  code: 'post-submission-test-bad-features',
  metadata: { code: 'post-submission-test-bad-features', name: 'Test, bad features' },
  scopes: ['form'],
  optionsSchema: z.object({}),
  job: { pool: 'light', requiredFeatures: ['no-such-feature'], run: () => Promise.resolve() },
};
