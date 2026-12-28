import { z } from 'zod';

// Refused at discovery: a step does not say which features it requires.
export const postSubmissionActionPluginDefinition = {
  code: 'post-submission-test-steps-no-features',
  metadata: { code: 'post-submission-test-steps-no-features', name: 'Test, step without features' },
  scopes: ['form'],
  optionsSchema: z.object({}),
  job: { pool: 'light', requiredFeatures: [], run: () => Promise.resolve() },
  steps: [{ name: 'email', pool: 'light', run: () => Promise.resolve() }],
};
