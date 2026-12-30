'use client';

import { useFeatureAllowed } from '@/src/shared/api/useFeatureAllowed';
import { FEATURE_CODES } from '@/src/shared/featureFlags/flags';
import { resolveRedirect } from './appRoutePolicy';
import { useAppSession } from './useAppSession';

/**
 * Whether a localized route opens for the signed-in user, by the rule AppAccessGuard applies to it.
 * False until the session and this app's features are known.
 */
export function useRouteOpens(path: string, locale: string): boolean {
  const session = useAppSession();
  const designMode = useFeatureAllowed(FEATURE_CODES.DESIGN_MODE);
  const submitMode = useFeatureAllowed(FEATURE_CODES.SUBMIT_MODE);
  if (
    !session.authenticated ||
    !session.sessionReady ||
    designMode === null ||
    submitMode === null
  ) {
    return false;
  }
  return resolveRedirect(path, locale, session, { designMode, submitMode }) === null;
}
