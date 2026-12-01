import type { Request, Response, NextFunction } from 'express';
import { UnauthorizedError, ForbiddenError, NotFoundError } from '../errors';
import { getSubmissionAccessTokenService } from './submissionAccessToken';
import type { SubmitterSubmission } from '../db/repos/submitterSubmissionRepo';
import { ApiErrorCodes } from '@soba/lib';

/**
 * Result of authorization decision: either an error or successful access.
 */
export interface AuthorizationSuccess {
  authorized: true;
}

export interface AuthorizationFailure {
  authorized: false;
  error: Error;
  statusCode: number;
}

export type AuthorizationResult = AuthorizationSuccess | AuthorizationFailure;

export function isAuthorizationFailure(
  result: AuthorizationResult,
): result is AuthorizationFailure {
  return !result.authorized;
}

/**
 * Context for authorization decision-making.
 */
export interface SubmissionAccessContext {
  /**
   * The submission being accessed.
   */
  submission: SubmitterSubmission;

  /**
   * Whether the submission is deleted.
   */
  isDeleted: boolean;

  /**
   * Whether the form is public.
   */
  isFormPublic: boolean;

  /**
   * Whether the form allows submission URL sharing.
   */
  allowSubmissionUrlSharing: boolean;

  /**
   * Whether the caller is authenticated (has a user).
   */
  isAuthenticated: boolean;

  /**
   * Whether the caller has form-level read permission.
   */
  hasFormLevelPermission: boolean;

  /**
   * Whether the caller has explicit submission-level permission.
   */
  hasSubmissionLevelPermission: boolean;

  /**
   * The access token from the X-Submission-Token header, if present.
   */
  accessToken?: string;

  /**
   * The operation being performed.
   */
  operation: 'read' | 'update' | 'delete' | 'review' | 'status' | 'file' | 'export';

  /**
   * The submission ID being accessed (for logging).
   */
  submissionId: string;

  /**
   * The form ID being accessed (for logging).
   */
  formId: string;
}

/**
 * Implements the authorization decision order from the specification:
 *
 * 1. Look up the form associated with the requested submission ID ✓ (caller responsibility)
 * 2. Determine whether the requester has the complete required form level permission
 * 3. If the requestor has the required form level permission, allow access
 * 4. If the submission is deleted, deny access unless the caller passed the form level permission check
 * 5. Apply the following anonymous/public read rule only when:
 *    - the form allows public access
 *    - the operation requests exactly SUBMISSION_READ
 *    - the submission is not deleted
 * 6. Under that rule:
 *    - allow the read if public URL sharing is enabled for the form
 *    - otherwise require a valid submission access token
 *    - never use this rule for update, delete, review, status, file, or export operations
 * 7. Check explicit user/submission level permissions
 * 8. Deny with 401 when no branch authorizes the caller
 */
export function authorizeSubmissionAccess(ctx: SubmissionAccessContext): AuthorizationResult {
  // Step 2-3: Check form-level permission first
  if (ctx.hasFormLevelPermission) {
    return { authorized: true };
  }

  // Step 4: Check if submission is deleted - deny unless form permission granted
  if (ctx.isDeleted) {
    const error = new NotFoundError('Submission not found', ApiErrorCodes.submission_not_found);
    return {
      authorized: false,
      error,
      statusCode: 404,
    };
  }

  // Step 5-6: Apply anonymous/public read rule
  if (
    ctx.isFormPublic &&
    ctx.operation === 'read' &&
    !ctx.isDeleted
  ) {
    // Check if URL sharing is enabled
    if (ctx.allowSubmissionUrlSharing) {
      // URL sharing is enabled - allow anonymous read
      return { authorized: true };
    }

    // URL sharing is disabled - require a valid access token
    if (ctx.accessToken) {
      const tokenService = getSubmissionAccessTokenService();
      const validatedSubmissionId = tokenService.validate(ctx.accessToken);

      // Verify the token is for this exact submission
      if (validatedSubmissionId === ctx.submissionId) {
        return { authorized: true };
      }
    }

    // No valid token - deny
    const error = new UnauthorizedError(
      'Not authorized to access this submission',
      ApiErrorCodes.read_denied,
    );
    return {
      authorized: false,
      error,
      statusCode: 401,
    };
  }

  // Step 7: Check submission-level permissions
  if (ctx.hasSubmissionLevelPermission) {
    return { authorized: true };
  }

  // Step 8: Deny - no authorization path found
  // Choose 401 for unauthenticated, 403 for authenticated
  const statusCode = ctx.isAuthenticated ? 403 : 401;
  const error = ctx.isAuthenticated
    ? new ForbiddenError(
      'Not authorized to access this submission',
      ApiErrorCodes.read_denied,
    )
    : new UnauthorizedError(
      'Not authorized to access this submission',
      ApiErrorCodes.read_denied,
    );

  return {
    authorized: false,
    error,
    statusCode,
  };
}

/**
 * Middleware factory for authorizing submission access.
 * To be used in routes that need to enforce submission access control.
 */
export function requireSubmissionAuthorization(
  operationFactory: (req: Request) => SubmissionAccessContext,
): (req: Request, res: Response, next: NextFunction) => void {
  return (req: Request, res: Response, next: NextFunction) => {
    try {
      const ctx = operationFactory(req);
      const result = authorizeSubmissionAccess(ctx);

      if (result.authorized) {
        next();
      } else if (isAuthorizationFailure(result)) {
        next(result.error);
      }
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Extract the submission access token from the X-Submission-Token header.
 */
export function extractSubmissionAccessToken(req: Request): string | undefined {
  const headerValue = req.get('X-Submission-Token');
  if (headerValue && typeof headerValue === 'string' && headerValue.trim()) {
    return headerValue.trim();
  }
  return undefined;
}
