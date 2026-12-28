import type { FeatureCode } from '../db/codes';
import { findInOrder } from '../inOrder';
import { isFeatureAvailable } from '../services/featureAvailabilityService';
import { JobCancelledError } from './errors';
import type { JobFacts } from './facts';

/**
 * Throws `JobCancelledError` naming the first of `requiredFeatures` that is not available for the
 * job's workspace and form.
 */
export const checkJobFeatures = async (
  requiredFeatures: readonly FeatureCode[],
  { workspaceId, formId }: Pick<JobFacts, 'workspaceId' | 'formId'>,
): Promise<void> => {
  const missing = await findInOrder(requiredFeatures, async (code) =>
    (await isFeatureAvailable(code, { workspaceId, formId })) ? undefined : code,
  );
  if (missing) throw new JobCancelledError(`Feature not available: ${missing}`);
};
