import type { RequestHandler } from 'express';

/**
 * Middleware that validates submission access tokens for public/anonymous submission reads.
 *
 * NOTE: This implementation is a stub pending proper implementation.
 * Token validation is currently disabled and all requests pass through to standard authorization.
 */
export const validateSubmissionAccessToken: RequestHandler = (req, res, next) => {
  // Token validation currently disabled - pass through to standard authorization
  next();
};
