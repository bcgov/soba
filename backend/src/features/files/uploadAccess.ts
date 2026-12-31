import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { SubmissionChangeStatus, ApiErrorCodes, uploadStatusOf } from '@soba/lib';
import { resolveCaller } from '../../core/middleware/actor';
import { refuseSubmitter, setSubmitContext } from '../../core/middleware/formSubmitAccess';
import { findSubmissionForCaller, SubmitterOperation } from '../../core/services/submitterAccess';
import { ConflictError, InternalError, NotFoundError, ValidationError } from '../../core/errors';
import { FORM_NOT_ACCEPTING_SUBMISSIONS, UPLOAD_CLOSED } from '../../core/messages';
import { closeUnlessDrainable } from './uploadBody';

const SubmissionIdSchema = z.uuid().toLowerCase();

export function setAuthorizedSubmissionId(res: Response, submissionId: string): void {
  res.locals.uploadSubmissionId = submissionId;
}

export function getAuthorizedSubmissionId(res: Response): string {
  const id = res.locals.uploadSubmissionId;
  if (typeof id !== 'string' || !id) {
    throw new InternalError('Authorized upload submissionId is missing');
  }
  return id;
}

/**
 * Authorize a file upload from one read of the submission, which also gives the workspace. Only an
 * in-progress submission (opened/draft/revising) accepts uploads. Access is decided before state so
 * a caller who may not write cannot read the state from a 409.
 */
export async function assertUploadAccess(req: Request, submissionId: string): Promise<void> {
  const caller = resolveCaller(req);
  const loaded = await findSubmissionForCaller(submissionId, caller);
  if (!loaded) {
    throw new NotFoundError('Submission not found', ApiErrorCodes.submission_not_found);
  }
  const { submission, access, form } = loaded;
  const target = { workspaceId: submission.workspaceId, formId: submission.formId, submissionId };
  const change = uploadStatusOf(access, form, caller);
  if (change.status === SubmissionChangeStatus.denied) {
    refuseSubmitter(req, SubmitterOperation.upload, target, change.code);
  }
  setSubmitContext(req, target);
  if (change.status === SubmissionChangeStatus.closed) {
    throw new ConflictError(
      change.code === ApiErrorCodes.form_unpublished
        ? FORM_NOT_ACCEPTING_SUBMISSIONS
        : UPLOAD_CLOSED,
      change.code,
    );
  }
}

/**
 * Authorize a file upload from the query string's `submissionId` before the multipart body is
 * parsed. A refusal closes the connection only when the body is too large to drain.
 */
export const requireUploadAccess = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const parsed = SubmissionIdSchema.safeParse(req.query.submissionId);
    if (!parsed.success) {
      throw new ValidationError(
        'submissionId query parameter must be a valid UUID',
        ApiErrorCodes.upload_invalid,
      );
    }
    const submissionId = parsed.data;
    await assertUploadAccess(req, submissionId);
    setAuthorizedSubmissionId(res, submissionId);
    next();
  } catch (error) {
    closeUnlessDrainable(req, res);
    next(error);
  }
};
