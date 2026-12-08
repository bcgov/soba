import { getSubmissionAccessTokenService } from '../../core/services/submissionAccessToken';

/**
 * Result of token generation attempt.
 */
export interface TokenGenerationResult {
  token: string;
  expiresAt: number;
}

export interface SubmissionData {
  id: string;
  workflowState: string;
}

export interface FormData {
  audienceMode: string;
  allowSubmissionUrlSharing: boolean;
}

/**
 * Generate a submission access token when applicable.
 *
 * Token is generated when ALL of these conditions are true:
 * - The submitter is unauthenticated (userId is null)
 * - The form is public
 * - The submission is final (not a draft)
 * - The form has URL sharing disabled
 *
 * Returns token and expiry if generated, or undefined otherwise.
 */
export function generateSubmissionAccessTokenIfNeeded(
  formId: string,
  submission: SubmissionData,
  userId: string | null,
  form?: FormData,
): TokenGenerationResult | undefined {
  // Guard against missing form
  if (!form) {
    return undefined;
  }

  // Check all conditions for token generation
  const isUnauthenticated = userId === null;
  const isPublicForm = form.audienceMode === 'public';
  const isUrlSharingDisabled = !form.allowSubmissionUrlSharing;
  const isSubmissionFinal = submission.workflowState !== 'draft';

  if (isUnauthenticated && isPublicForm && isUrlSharingDisabled && isSubmissionFinal) {
    const tokenService = getSubmissionAccessTokenService();
    const token = tokenService.generate(submission.id);
    const expiresAt = tokenService.getExpiryFromToken(token);

    if (expiresAt === null) {
      throw new Error('Failed to extract expiry from generated token');
    }

    return { token, expiresAt };
  }

  return undefined;
}
