'use client';

import { useMemo } from 'react';

/**
 * Determines whether to render submission details on the confirmation screen.
 *
 * Rules:
 * - Don't render if hideSubmissionContentOnSuccess is true
 * - Otherwise, render (user has access to data since they got here)
 */
export function useShouldRenderSubmissionDetails(hideSubmissionContentOnSuccess: boolean): boolean {
  return useMemo(
    () => !hideSubmissionContentOnSuccess,
    [hideSubmissionContentOnSuccess],
  );
}
