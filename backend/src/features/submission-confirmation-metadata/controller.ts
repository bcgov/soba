import { Response } from 'express';
import { asyncHandler } from '../../core/api/shared/asyncHandler';
import { NotFoundError } from '../../core/errors';
import { getSubmissionConfirmationMetadata } from './service';
import type { Request } from 'express';
import { z } from 'zod';
import { db } from '../../core/db/client';
import { forms } from '../../core/db/schema/forms';
import { eq } from 'drizzle-orm';

const FormIdParamsSchema = z.object({
  formId: z.string().uuid(),
});

type FormIdParams = z.infer<typeof FormIdParamsSchema>;

/**
 * GET /api/v1/submit/meta/forms/:formId
 *
 * Get submission confirmation metadata for a form. This unauthenticated endpoint provides
 * the minimum information needed for a client to:
 * - Determine if the form is public (can anonymous users submit?)
 * - Route authentication (do they need to sign in?)
 * - Decide confirmation presentation (static vs full)
 *
 * Returns public form metadata without any submission data.
 */
export const getSubmissionConfirmationMeta = asyncHandler(
  async (req: Request<FormIdParams>, res: Response) => {
    const { formId } = req.params;

    // Look up the form to get its workspace ID (forms are uniquely identified globally by ID)
    const formRow = await db.query.forms.findFirst({
      where: eq(forms.id, formId),
      columns: { workspaceId: true, deletedAt: true },
    });

    if (!formRow || formRow.deletedAt) {
      throw new NotFoundError('Form not found');
    }

    const metadata = await getSubmissionConfirmationMetadata(formRow.workspaceId, formId);
    if (!metadata) {
      throw new NotFoundError('Form not found');
    }

    res.json(metadata);
  },
);
