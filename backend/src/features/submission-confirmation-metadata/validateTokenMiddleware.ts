import type { RequestHandler } from 'express';
import { getSubmissionAccessTokenService } from '../../core/services/submissionAccessToken';

/**
 * Middleware that extracts and validates submission access tokens.
 * Tokens are passed via the X-Submission-Token header for anonymous submission reads.
 *
 * Token format: submissionId.expiryUnixMilliseconds.hexHmacSignature
 * This middleware validates the token and attaches the submission ID to the request if valid.
 */
export const validateSubmissionAccessToken: RequestHandler = (req, res, next) => {
  // Extract token from X-Submission-Token header if present
  const tokenHeader = req.headers['x-submission-token'];
  if (!tokenHeader || typeof tokenHeader !== 'string') {
    // No token provided - continue to standard authorization
    next();
    return;
  }

  try {
    const tokenService = getSubmissionAccessTokenService();
    const submissionIdFromToken = tokenService.validate(tokenHeader);

    if (submissionIdFromToken) {
      // Valid token - attach to request for use in authorization
      (req as any).submissionAccessToken = tokenHeader;
      (req as any).submissionIdFromToken = submissionIdFromToken;
    }
    // If token is invalid/expired, don't attach it - continue to standard authorization
    // which will then reject the request with 401

    next();
  } catch (err) {
    // Error validating token - continue to standard authorization
    next();
  }
};

