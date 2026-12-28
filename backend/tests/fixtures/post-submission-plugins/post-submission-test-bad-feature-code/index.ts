import { z } from 'zod';

// Refused at discovery: its own feature does not exist.
export const postSubmissionActionPluginDefinition = {
  code: 'post-submission-test-bad-feature-code',
  metadata: { code: 'post-submission-test-bad-feature-code', name: 'Test, bad feature code' },
  featureCode: 'no-such-feature',
  scopes: ['form'],
  optionsSchema: z.object({}),
  job: { pool: 'light', requiredFeatures: [], run: () => Promise.resolve() },
};
