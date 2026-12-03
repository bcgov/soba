import type { RequestHandler } from 'express';
import { requireSubmissionRead as libRequireSubmissionRead } from '../../core/middleware/formSubmitAccess';

/**
 * Enhanced submission read guard that supports token-based access.
 *
 * Currently just delegates to standard authorization.
 * Token-based access is not yet fully implemented.
 */
export const requireSubmissionReadWithTokenSupport: RequestHandler = (req, res, next) => {
  libRequireSubmissionRead(req, res, next);
};

