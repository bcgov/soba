import { getSubmissionAccessTokenService } from '../../core/services/submissionAccessToken';
import { getFormById } from '../../core/db/repos/formRepo';
import { findFormAudience } from '../../core/db/repos/audienceSettingRepo';
import { findConfirmationSettings } from '../form-settings/confirmation/repo';
import type { SubmitterSubmission } from '../../core/db/repos/submitterSubmissionRepo';

export interface SubmissionWithAccessToken {
  submission: SubmitterSubmission;
  accessToken?: string;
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
 * Returns the token string if generated, or undefined otherwise.
 */
export async function generateSubmissionAccessTokenIfNeeded(
  workspaceId: string,
  formId: string,
  submission: SubmitterSubmission,
  userId: string | null,
): Promise<string | undefined> {
  // Only generate tokens for unauthenticated submitters
  if (userId) return undefined;

  // Only for final submissions (not drafts)
  // isDraft is true for opened/draft states
  if (submission.isDraft) return undefined;

  // Check if form is public
  const audienceRow = await findFormAudience(workspaceId, formId);
  if (!audienceRow) return undefined;

  const audience = audienceRow.own ?? audienceRow.workspace;
  if (audience.mode !== 'public') return undefined;

  // Check if URL sharing is disabled
  const confirmationSettings = await findConfirmationSettings(workspaceId, formId);
  if (!confirmationSettings || confirmationSettings.allowSubmissionUrlSharing) return undefined;

  // Generate and return the token
  const tokenService = getSubmissionAccessTokenService();
  return tokenService.generateToken(submission.id);
}
