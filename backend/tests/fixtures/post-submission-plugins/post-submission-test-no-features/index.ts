import { z } from 'zod';

// Refused at discovery: its job does not say which features it requires.
export const postSubmissionActionPluginDefinition = {
  code: 'post-submission-test-no-features',
  metadata: { code: 'post-submission-test-no-features', name: 'Test, no features' },
  scopes: ['form'],
  optionsSchema: z.object({}),
  job: { pool: 'light', run: () => Promise.resolve() },
};
