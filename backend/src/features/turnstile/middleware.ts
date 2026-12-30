import { ApiErrorCodes, type OpenSubmissionBody } from '@soba/lib';
import type { RequestHandler } from 'express';
import { loadedForm } from '../../core/middleware/formSubmitAccess';
import { resolveCaller } from '../../core/middleware/actor';
import { ForbiddenError } from '../../core/errors';
import { isTurnstileRequired } from './policy';
import { verifyTurnstileToken, requireTurnstileSettings } from './siteverify';

/**
 * Opening a submission: an anonymous caller (or other protected caller) must send a Turnstile token
 * Cloudflare accepts for this form. Runs after requireSubmissionStart, so the form is loaded and the
 * caller may open it. Sets req.turnstileProof for the open transaction to spend.
 */
export const requireTurnstile: RequestHandler = async (req, _res, next) => {
  try {
    const form = loadedForm(req);
    const required = await isTurnstileRequired(resolveCaller(req), {
      workspaceId: form.workspaceId,
      formId: form.id,
    });
    if (!required) return next();
    const { turnstileToken: token, id: submissionId } = req.body as OpenSubmissionBody;
    if (!token) {
      requireTurnstileSettings();
      throw new ForbiddenError(
        'Complete the verification before submitting',
        ApiErrorCodes.turnstile_required,
      );
    }
    req.turnstileProof = await verifyTurnstileToken({
      token,
      formId: form.id,
      submissionId,
    });
    next();
  } catch (error) {
    next(error);
  }
};
