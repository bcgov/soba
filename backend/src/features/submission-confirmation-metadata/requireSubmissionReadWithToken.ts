import type { RequestHandler } from 'express';
import {
  authorizeSubmissionAccess,
  isAuthorizationFailure,
  type SubmissionAccessContext,
} from '../../core/services/submissionAccessControl';
import { loadedSubmission } from '../../core/middleware/formSubmitAccess';
import { UnauthorizedError, ForbiddenError } from '../../core/errors';
import { ApiErrorCodes } from '@soba/lib';

/**
 * Enhanced submission read guard that supports token-based access.
 *
 * Uses the new authorization logic that:
 * 1. Checks form-level permissions (authenticated users with any role)
 * 2. For anonymous users on public forms: checks URL sharing setting and validates tokens
 * 3. Falls back to submission-level permissions
 * 4. Returns 401/403 if no authorization path succeeds
 */
export const requireSubmissionReadWithTokenSupport: RequestHandler = (req, res, next) => {
  try {
    const { submission, access, form } = loadedSubmission(req);
    const isAuthenticated = !!req.user;

    // Extract token if it was validated by middleware
    const accessToken = (req as unknown as Record<string, unknown>).submissionAccessToken as
      | string
      | undefined;

    // Any role (owner, collaborator, reviewer, etc.) grants access
    const hasRole = access.role !== null;

    // Build authorization context for the new decision logic
    const authContext: SubmissionAccessContext = {
      submission: { submission, access, form },
      isDeleted: false, // Deletion is handled at a different layer
      isFormPublic: form.audienceMode === 'public',
      operation: 'read',
      allowSubmissionUrlSharing: form.allowSubmissionUrlSharing,
      accessToken,
      isAuthenticated,
      // For authenticated users: having any role allows form-level access
      hasFormLevelPermission: isAuthenticated && hasRole,
      // Submission-level permission: same as form-level for reads (any role grants access)
      hasSubmissionLevelPermission: hasRole,
      submissionId: submission.id,
      formId: form.id,
    };

    const result = authorizeSubmissionAccess(authContext);

    if (result.authorized) {
      next();
    } else if (isAuthorizationFailure(result)) {
      next(result.error);
    } else {
      // Generic denial
      const error = isAuthenticated
        ? new ForbiddenError('Not authorized to access this submission', ApiErrorCodes.read_denied)
        : new UnauthorizedError(
            'Not authorized to access this submission',
            ApiErrorCodes.read_denied,
          );
      next(error);
    }
  } catch (error) {
    next(error);
  }
};
