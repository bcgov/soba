import { PUBLIC_PROVIDER_CODE } from '@soba/lib';
import { env } from '../../core/config/env';
import { Features } from '../../core/db/codes';
import { isFeatureAvailable } from '../../core/services/featureAvailabilityService';
/** Whether this caller must pass Turnstile before opening a submission on the form. */
export const isTurnstileRequired = async (
  caller: { idpCode?: string | null },
  scope: { workspaceId: string; formId: string },
): Promise<boolean> => {
  const provider = (caller.idpCode ?? PUBLIC_PROVIDER_CODE).toLowerCase();
  if (!env.getTurnstileSettings().protectedProviders.includes(provider)) return false;
  return isFeatureAvailable(Features.turnstile, scope);
};
