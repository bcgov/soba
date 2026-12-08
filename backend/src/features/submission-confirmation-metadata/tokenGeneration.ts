import { getSubmissionAccessTokenService } from '../../core/services/submissionAccessToken';

/**
 * Generate a submission access token when applicable.
 *
 * Token is generated when ALL of these conditions are true:
 * - The submitter is unauthenticated (userId is null)
 * - The form is public
 * - The submission is final (not a draft)
 * - The form has URL sharing disabled
 *
 * Returns the token string if generated, or undefined otherwise.
 */
export async function generateSubmissionAccessTokenIfNeeded(
  workspaceId: string,
  formId: string,
  submission: any,
  userId: string | null,
  form?: any,
): Promise<string | undefined> {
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
    return tokenService.generate(submission.id);
  }

  return undefined;
}

