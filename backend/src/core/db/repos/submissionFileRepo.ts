import { and, eq, isNull } from 'drizzle-orm';
import { ApiErrorCodes, isSubmissionEditable } from '@soba/lib';
import { ConflictError, NotFoundError } from '../../errors';
import { UPLOAD_CLOSED } from '../../messages';
import { db, type Tx } from '../client';
import { files, submissionFiles, submissions } from '../schema';
import type { FileRecord } from './fileRepo';

export interface SubmissionFileLink {
  fileId: string;
  submissionId: string;
  workspaceId: string;
  createdBy: string;
}

/** Refuse a file for a submission that is gone (undefined) or that its submitters can't edit. */
export const assertTakesUploads = (submission: { workflowState: string } | undefined): void => {
  if (!submission) {
    throw new NotFoundError('Submission not found', ApiErrorCodes.submission_not_found);
  }
  if (!isSubmissionEditable(submission.workflowState)) {
    throw new ConflictError(UPLOAD_CLOSED, ApiErrorCodes.upload_closed);
  }
};

/**
 * Link a file to a live submission that still takes uploads. Every change to the submission's state
 * locks its row for update, so the share lock here orders the link against it: the link commits
 * first, or waits and sees the new state.
 */
export const linkFileToSubmission = async (tx: Tx, link: SubmissionFileLink): Promise<void> => {
  const [submission] = await tx
    .select({ workflowState: submissions.workflowState })
    .from(submissions)
    .where(
      and(
        eq(submissions.id, link.submissionId),
        eq(submissions.workspaceId, link.workspaceId),
        isNull(submissions.deletedAt),
      ),
    )
    .limit(1)
    .for('share');
  assertTakesUploads(submission);
  await tx.insert(submissionFiles).values({
    fileId: link.fileId,
    submissionId: link.submissionId,
    workspaceId: link.workspaceId,
    createdBy: link.createdBy,
  });
};

export const unlinkSubmissionFile = async (tx: Tx, fileId: string): Promise<void> => {
  await tx.delete(submissionFiles).where(eq(submissionFiles.fileId, fileId));
};

/** The file and the submission it is attached to; null when the file has no submission link. */
export const getSubmissionFileByFileId = async (
  fileId: string,
): Promise<{ file: FileRecord; submissionId: string } | null> => {
  const rows = await db
    .select({ file: files, submissionId: submissionFiles.submissionId })
    .from(submissionFiles)
    .innerJoin(files, eq(files.id, submissionFiles.fileId))
    .where(eq(submissionFiles.fileId, fileId))
    .limit(1);
  return rows[0] ?? null;
};
