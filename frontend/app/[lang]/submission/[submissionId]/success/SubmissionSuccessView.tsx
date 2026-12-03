'use client';

import { SubmissionView } from '@/src/features/submit-mode/ui/SubmissionView';
import { SubmissionAccessTokenProvider } from '@/src/features/submission-confirmation/hooks/useSubmissionAccessToken';

/**
 * Client wrapper for the submission success view.
 * Wraps SubmissionView with the token provider to manage token lifecycle during confirmation.
 */
export function SubmissionSuccessView({ submissionId }: Readonly<{ submissionId: string }>) {
  return (
    <SubmissionAccessTokenProvider submissionId={submissionId}>
      <SubmissionView key={submissionId} success />
    </SubmissionAccessTokenProvider>
  );
}
