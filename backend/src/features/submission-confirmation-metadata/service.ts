import { getFormById } from '../../core/db/repos/formRepo';
import { findFormAudience } from '../../core/db/repos/audienceSettingRepo';
import { findConfirmationSettings } from '../form-settings/confirmation/repo';
import type { ConfirmationSettings } from '@soba/lib';

export interface SubmissionConfirmationMetadata {
  formId: string;
  isPublic: boolean;
  confirmationSettings: ConfirmationSettings;
}

/**
 * Get submission confirmation metadata for a form. This endpoint provides only the minimum
 * information needed for authentication routing and confirmation presentation on the client.
 *
 * Returns:
 * - Form identity (formId)
 * - Public/private status (isPublic)
 * - Confirmation display settings (allowSubmitterEmailCopy, showConfirmationId, etc.)
 * - URL sharing setting (allowSubmissionUrlSharing)
 * - Hide content setting (hideSubmissionContentOnSuccess)
 *
 * Does NOT return:
 * - Submitted values, uploaded files, notes
 * - Submission status, audit history
 * - Recipients, exports, or any other sensitive submission content
 */
export async function getSubmissionConfirmationMetadata(
  workspaceId: string,
  formId: string,
): Promise<SubmissionConfirmationMetadata | null> {
  // Look up the form
  const form = await getFormById(workspaceId, formId);
  if (!form) return null;

  // Determine if form is public by checking its audience setting
  const audienceRow = await findFormAudience(workspaceId, formId);
  if (!audienceRow) return null;

  // Form is public if its own mode is 'public', or if it inherits and workspace is 'public'
  const audience = audienceRow.own ?? audienceRow.workspace;
  const isPublic = audience.mode === 'public';

  // Get confirmation settings for the form (falls back to workspace defaults)
  const confirmationSettings = await findConfirmationSettings(workspaceId, formId);
  if (!confirmationSettings) return null;

  return {
    formId,
    isPublic,
    confirmationSettings: {
      allowSubmitterEmailCopy: confirmationSettings.allowSubmitterEmailCopy,
      showConfirmationId: confirmationSettings.showConfirmationId,
      allowSubmissionUrlSharing: confirmationSettings.allowSubmissionUrlSharing,
      hideSubmissionContentOnSuccess: confirmationSettings.hideSubmissionContentOnSuccess,
    },
  };
}
