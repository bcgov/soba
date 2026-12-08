import { Response } from 'express';
import { z } from 'zod';
import {
  OpenSubmissionBodySchema,
  SubmissionDataBodySchema,
  SubmissionIdParamsSchema,
  SubmitSubmissionBodySchema,
} from './schema';
import { submissionsApiService } from './service';
import type { ListSubmissionsQueryInput } from './serviceFactory';
import { asyncHandler } from '../shared/asyncHandler';
import { ApiErrorCodes } from '@soba/lib';
import { NotFoundError } from '../../errors';
import type { Request } from 'express';

type OpenSubmissionBody = z.infer<typeof OpenSubmissionBodySchema>;
type SubmissionIdParams = z.infer<typeof SubmissionIdParamsSchema>;
type SubmissionDataBody = z.infer<typeof SubmissionDataBodySchema>;
type SubmitSubmissionBody = z.infer<typeof SubmitSubmissionBodySchema>;

const SUBMISSION_NOT_FOUND = 'Submission not found';

export const getSubmission = asyncHandler(
  async (req: Request<SubmissionIdParams>, res: Response) => {
    const ctx = req.coreContext!;
    const result = await submissionsApiService.get(ctx, req.params.id);
    if (!result) {
      throw new NotFoundError(SUBMISSION_NOT_FOUND);
    }
    res.json(result);
  },
);

export const getSubmissionData = asyncHandler(
  async (req: Request<SubmissionIdParams>, res: Response) => {
    const ctx = req.coreContext!;
    const result = await submissionsApiService.getData(ctx, req.params.id);
    if (!result) {
      throw new NotFoundError('Submission content not found');
    }
    res.json(result);
  },
);

/** Staff change a submitted submission's answers. Runs after requireFormPermissions(update). */
export const updateSubmissionData = asyncHandler(
  async (req: Request<SubmissionIdParams, unknown, SubmissionDataBody>, res: Response) => {
    const ctx = req.coreContext!;
    res.json(await submissionsApiService.editData(ctx, req.params.id, req.body));
  },
);

export const listSubmissions = asyncHandler(async (req: Request, res: Response) => {
  const scope = req.listScope!;
  const result = await submissionsApiService.list(
    { workspaceIds: scope.workspaceIds, actorId: scope.actorId, formAccess: scope.formAccess },
    { ...(req.query as unknown as ListSubmissionsQueryInput), locale: req.sortLocale! },
  );
  res.json(result);
});

export const openSubmission = asyncHandler(
  async (req: Request<unknown, unknown, OpenSubmissionBody>, res: Response) => {
    const ctx = req.coreContext!;
    // 201 when this call created the row, 200 when it idempotently returned an existing one.
    const { created, submission } = await submissionsApiService.open(ctx, req.body);
    res.status(created ? 201 : 200).json(submission);
  },
);

export const saveSubmission = asyncHandler(
  async (req: Request<SubmissionIdParams, unknown, SubmissionDataBody>, res: Response) => {
    const ctx = req.coreContext!;
    const result = await submissionsApiService.save(ctx, req.params.id, req.body);
    res.json(result);
  },
);

export const submitSubmission = asyncHandler(
  async (req: Request<SubmissionIdParams, unknown, SubmitSubmissionBody>, res: Response) => {
    const ctx = req.coreContext!;
    const result = await submissionsApiService.submit(ctx, req.params.id, req.body);
    
    // Generate submission access token for unauthenticated users on public forms
    // when URL sharing is disabled
    let submissionAccessToken: string | undefined;
    let expiresAtMs: number | undefined;
    
    try {
      const isUnauthenticated = !req.user;
      if (isUnauthenticated && result.formId) {
        // Load form to check audience and settings
        const { findLiveSubmitterForm } = await import(
          '../../db/repos/submitterFormRepo'
        );
        const form = await findLiveSubmitterForm({ userId: null, formId: result.formId });
        
        if (form) {
          const { getSubmissionAccessTokenService } = await import(
            '../../services/submissionAccessToken'
          );
          const tokenService = getSubmissionAccessTokenService();
          
          // Check all conditions for token generation
          const isPublicForm = form.audienceMode === 'public';
          const isUrlSharingDisabled = form.allowSubmissionUrlSharing === false;
          const isSubmissionFinal = result.workflowState !== 'draft';
          
          if (isPublicForm && isUrlSharingDisabled && isSubmissionFinal) {
            submissionAccessToken = tokenService.generate(req.params.id);
            // Extract expiry from token (format: submissionId.expiryMs.signature)
            const parts = submissionAccessToken.split('.');
            if (parts.length === 3) {
              expiresAtMs = parseInt(parts[1], 10);
            }
          }
        }
      }
    } catch (err) {
      // Log error but don't fail the submission - token is optional
      console.error('[ERROR] Failed to generate access token:', err);
    }
    
    // Add token to response if generated
    const response = {
      ...result,
      submissionAccessToken,
      expiresAt: expiresAtMs,
    };
    
    res.json(response);
  },
);

export const deleteSubmission = asyncHandler(
  async (req: Request<SubmissionIdParams>, res: Response) => {
    const ctx = req.coreContext!;
    const result = await submissionsApiService.delete(ctx, req.params.id);
    if (!result) {
      throw new NotFoundError(SUBMISSION_NOT_FOUND);
    }
    res.status(204).send();
  },
);

export const deleteUnsubmittedSubmission = asyncHandler(
  async (req: Request<SubmissionIdParams>, res: Response) => {
    const ctx = req.coreContext!;
    const result = await submissionsApiService.deleteUnsubmitted(ctx, req.params.id);
    if (!result) {
      throw new NotFoundError(SUBMISSION_NOT_FOUND, ApiErrorCodes.submission_not_found);
    }
    res.status(204).send();
  },
);

