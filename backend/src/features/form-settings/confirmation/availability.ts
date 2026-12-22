import { CONFIRMATION_SCREEN_FEATURE } from '@soba/lib';
import {
  isFeatureAvailable,
  type FeatureScopeContext,
} from '../../../core/services/featureAvailabilityService';

/** True when the group's feature and the setting's own are both available for the scope. */
export const isConfirmationScreenAvailable = async (scope: FeatureScopeContext): Promise<boolean> =>
  isFeatureAvailable(CONFIRMATION_SCREEN_FEATURE, scope);
