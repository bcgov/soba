import { useId } from 'react';
import useSWR from 'swr';
import { sessionReadConfig } from '@/src/shared/api/swrConfig';
import { FEATURE_CODES } from '@/src/shared/featureFlags/flags';
import {
  fetchFeatureAvailability,
  type FeatureScopeQuery,
} from '@/src/shared/featureFlags/featureAvailability';
import { CONFIRMATION_SCREEN_FEATURE } from '@/src/types/formSettings';

/** What the Confirmation Screen card can show for a workspace or a form. */
export interface ConfirmationScreenAvailability {
  enabled: boolean;
  /** Email copies are sent only while notifications are on. */
  notifications: boolean;
}

const NOTHING: ConfirmationScreenAvailability = {
  enabled: false,
  notifications: false,
};

const readAvailability = async (
  scope: FeatureScopeQuery,
): Promise<ConfirmationScreenAvailability> => {
  const [enabled, notifications] = await Promise.all([
    fetchFeatureAvailability(CONFIRMATION_SCREEN_FEATURE, scope),
    fetchFeatureAvailability(FEATURE_CODES.NOTIFICATIONS, scope),
  ]);
  return {
    enabled,
    notifications,
  };
};

/** True when the card has a setting to show; undefined while that is not known. */
export const hasConfirmationSettings = (
  availability: ConfirmationScreenAvailability | undefined,
): boolean | undefined => availability?.enabled;

/**
 * What the Confirmation Screen card can show for a workspace, or for a form, which names its
 * workspace too in case a feature is scoped. Asked anew each time the caller mounts, as
 * usePostSubmissionAvailable is. Undefined while the checks run; nothing without a scope, and for
 * any check that fails.
 */
export function useConfirmationScreenAvailable(
  scope: { workspaceId: string; formId?: string } | null,
): ConfirmationScreenAvailability | undefined {
  const readId = useId();
  const { data } = useSWR(
    scope
      ? ['confirmation-screen-available', scope.workspaceId, scope.formId ?? null, readId]
      : null,
    () => readAvailability(scope ?? {}),
    sessionReadConfig,
  );
  return scope ? data : NOTHING;
}
