import type { RequestHandler } from 'express';
import { validateSubmissionAccessToken } from './validateTokenMiddleware';
import { requireSubmissionRead as libRequireSubmissionRead } from '../../core/middleware/formSubmitAccess';

/**
 * Enhanced submission read guard that supports token-based access.
 *
 * This middleware first attempts to validate a submission access token (if present).
 * If the token is valid, access is granted.
 * If no token is present, falls through to standard @soba/lib authorization.
 */
export const requireSubmissionReadWithTokenSupport: RequestHandler = (req, res, next) => {
  // Try token validation first
  validateSubmissionAccessToken(req, res, (tokenError) => {
    if (tokenError) {
      // Token validation failed - return the error
      return next(tokenError);
    }

    // If token authorization passed, skip standard authorization
    if (req.tokenAuthorizationPassed) {
      return next();
    }

    // Otherwise, run standard authorization
    libRequireSubmissionRead(req, res, next);
  });
};
