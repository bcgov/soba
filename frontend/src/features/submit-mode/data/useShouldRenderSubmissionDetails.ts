'use client';

import { useMemo } from 'react';

/**
 * Determines whether to render submission details on the confirmation screen.
 *
 * Rules:
 * - Don't render if hideSubmissionContentOnSuccess is true
 * - Otherwise, render (user has access to data since they got here)
 */
export function useShouldRenderSubmissionDetails(
  hideSubmissionContentOnSuccess: boolean,
): boolean {
  return useMemo(() => {
    // If the form is configured to hide content on success, don't render details
    if (hideSubmissionContentOnSuccess) {
      return false;
    }

    // Otherwise render (user has access)
    return true;
  }, [hideSubmissionContentOnSuccess]);
}
