import type { RequestHandler } from 'express';
import {
  authorizeSubmissionAccess,
  extractSubmissionAccessToken,
  isAuthorizationFailure,
  type SubmissionAccessContext,
} from '../../core/services/submissionAccessControl';
import { getSubmissionAccessTokenService } from '../../core/services/submissionAccessToken';
import { findFormAudience } from '../../core/db/repos/audienceSettingRepo';
import { findConfirmationSettings } from '../form-settings/confirmation/repo';
import { resolveCaller } from '../../core/middleware/actor';
import { loadedSubmission } from '../../core/middleware/formSubmitAccess';

/**
 * Middleware that validates submission access tokens for public/anonymous submission reads.
 *
 * This middleware runs BEFORE the standard @soba/lib authorization to handle the special case
 * of unauthenticated users accessing submissions with valid access tokens.
 *
 * If access is authorized via token, we bypass further authorization checks.
 * If access is denied, we pass through to let the standard @soba/lib authorization handle it.
 */
export const validateSubmissionAccessToken: RequestHandler = async (req, res, next) => {
  try {
    const { submission, form } = loadedSubmission(req);
    const accessToken = extractSubmissionAccessToken(req);
    const caller = resolveCaller(req);

    // Only process if there's an access token
    if (!accessToken) {
      return next();
    }

    // Build authorization context for token validation
    const audienceRow = await findFormAudience(submission.workspaceId, submission.formId);
    const isFormPublic = audienceRow ? (audienceRow.own ?? audienceRow.workspace).mode === 'public' : false;

    const confirmationSettings = await findConfirmationSettings(
      submission.workspaceId,
      submission.formId,
    );

    const authContext: SubmissionAccessContext = {
      submission: {
        id: submission.id,
        submitterId: submission.submitterId,
        isDraft: submission.isDraft,
      },
      isDeleted: submission.deletedAt !== null,
      isFormPublic,
      allowSubmissionUrlSharing: confirmationSettings?.allowSubmissionUrlSharing ?? true,
      operation: 'read', // Token only authorizes read operations
      accessToken,
      submissionId: submission.id,
      hasFormLevelPermission: false, // Tokens don't grant form-level permissions
      hasSubmissionLevelPermission: false, // Tokens don't grant submission-level permissions
      isAuthenticatedRequester: !!caller.userId,
      userId: caller.userId,
    };

    // Check authorization using our token validation logic
    const result = authorizeSubmissionAccess(authContext);

    if (!isAuthorizationFailure(result)) {
      // Token is valid - access is authorized
      // Mark on request so we can skip standard authorization
      req.tokenAuthorizationPassed = true;
      return next();
    } else {
      // Token validation failed - return the error
      return res.status(result.statusCode).json({ error: result.error.message });
    }
  } catch (error) {
    // On error, pass through to standard authorization
    next(error);
  }
};
