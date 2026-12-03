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
 *
 * NOTE: This implementation is a stub pending proper implementation.
 * Token generation is currently disabled.
 */
export async function generateSubmissionAccessTokenIfNeeded(
  workspaceId: string,
  formId: string,
  submission: any,
  userId: string | null,
): Promise<string | undefined> {
  // Token generation currently disabled
  return undefined;
}
