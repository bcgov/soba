import { Request, Response } from 'express';
import { ApiErrorCodes, isIdentifiedCaller } from '@soba/lib';
import { env } from '../../core/config/env';
import { filesService } from './service';
import { isBlockedExtension } from './config';
import { resolveCaller } from '../../core/middleware/actor';
import { accessDenial, FILE_ACCESS_DENIED } from '../../core/middleware/formSubmitAccess';
import {
  checkedFileName,
  getStagedUpload,
  parseUploadToTemp,
  removeStagedUploads,
} from '../../core/middleware/parseUpload';
import { getTempStorageAdapter } from '../../core/integrations/plugins/PluginRegistry';
import { runMiddleware } from '../../core/middleware/runMiddleware';
import { storedOrThrow } from '../../core/services/fileStore';
import type { FileRecord } from '../../core/db/repos/fileRepo';
import { sendStoredFile } from '../../core/api/shared/sendStoredFile';
import { log } from '../../core/logging';
import {
  NotFoundError,
  PayloadTooLargeError,
  ServiceUnavailableError,
  UnsupportedMediaTypeError,
  ValidationError,
} from '../../core/errors';
import { assertUploadAccess, getAuthorizedSubmissionId } from './uploadAccess';
import { closeUnlessDrainable, declaresOversizedBody, maxFileBytes } from './uploadBody';
import { inFlightUploads, takeUploadSlot, UPLOAD_BUSY } from './uploadSlots';

const FILE_NOT_FOUND = 'File not found';
const FILE_UNAVAILABLE = 'File content unavailable';

const maxConcurrentUploads = env.getFilesMaxConcurrentUploads();
const parseFileUpload = parseUploadToTemp(maxFileBytes, getTempStorageAdapter);

export async function uploadFileHandler(req: Request, res: Response): Promise<void> {
  // requireUploadAccess checked the query submissionId and populated coreContext before parsing.
  const ctx = req.coreContext!;
  const submissionId = getAuthorizedSubmissionId(res);

  // A request the client already dropped emits nothing more, so the parser would wait forever.
  if (req.destroyed) {
    res.setHeader('Connection', 'close');
    throw new ValidationError('Request closed', ApiErrorCodes.upload_invalid);
  }

  if (declaresOversizedBody(req)) {
    res.setHeader('Connection', 'close');
    throw new PayloadTooLargeError('File too large', ApiErrorCodes.file_too_large);
  }

  const release = takeUploadSlot(maxConcurrentUploads);
  if (!release) {
    log.warn(
      { inFlight: inFlightUploads(), max: maxConcurrentUploads },
      'Upload rejected: concurrent upload limit reached',
    );
    closeUnlessDrainable(req, res);
    res.setHeader('Retry-After', '5');
    throw new ServiceUnavailableError(UPLOAD_BUSY, ApiErrorCodes.upload_busy);
  }

  let record: FileRecord;
  try {
    await runMiddleware(parseFileUpload, req, res);

    const bodySubmissionId = (req.body as { submissionId?: unknown } | undefined)?.submissionId;
    if (
      bodySubmissionId !== undefined &&
      (typeof bodySubmissionId !== 'string' ||
        bodySubmissionId.trim().toLowerCase() !== submissionId)
    ) {
      throw new ValidationError(
        'Multipart submissionId does not match query submissionId',
        ApiErrorCodes.upload_invalid,
      );
    }

    const uploaded = getStagedUpload(req);
    const filename = checkedFileName(
      (req.body?.fileName as string) || (req.body?.name as string) || uploaded.originalname,
    );

    // Always reject blocked extensions, regardless of the form's designer-configured fileTypes.
    // Check both the stored name and the real uploaded name (they can differ via fileNameTemplate).
    if (isBlockedExtension(uploaded.originalname) || isBlockedExtension(filename)) {
      throw new UnsupportedMediaTypeError('File type not allowed', ApiErrorCodes.file_type_blocked);
    }

    // Re-check access and state after the body finishes uploading: the submission may have been
    // submitted or a grant revoked while the body was in flight.
    await assertUploadAccess(req, submissionId);

    record = storedOrThrow(
      await filesService.upload({
        workspaceId: ctx.workspaceId,
        actorId: ctx.actorId,
        filename,
        contentType: uploaded.mimetype,
        size: uploaded.size,
        open: () => getTempStorageAdapter().createReadStream(uploaded.staged),
        submissionId,
      }),
    );
  } catch (err) {
    if (!req.readableEnded) closeUnlessDrainable(req, res);
    throw err;
  } finally {
    // The temp copy goes before the slot, so the slots bound temp storage too; both before any
    // answer.
    await removeStagedUploads(req, getTempStorageAdapter);
    release();
  }

  // The chefs provider builds each file's URL as `${filesUrl}/${id}`, so it only needs the id
  // (name/size/type are used for the Form.io file value).
  res.json({
    id: record.id,
    name: record.filename,
    originalName: record.filename,
    size: record.size,
    type: record.contentType,
  });
}

export async function downloadFileHandler(req: Request, res: Response): Promise<void> {
  const caller = resolveCaller(req);
  if (!isIdentifiedCaller(caller)) {
    throw accessDenial(req, FILE_ACCESS_DENIED, ApiErrorCodes.read_denied);
  }
  const result = await filesService.getForCaller(req.params.id, caller);
  if (result === 'notfound') {
    throw new NotFoundError(FILE_NOT_FOUND, ApiErrorCodes.file_not_found);
  }
  if (result === 'denied') {
    throw accessDenial(req, FILE_ACCESS_DENIED, ApiErrorCodes.read_denied);
  }
  if (result === 'unavailable') {
    throw new ServiceUnavailableError(FILE_UNAVAILABLE, ApiErrorCodes.file_unavailable);
  }
  await sendStoredFile(res, result.record, result.file, 'inline');
}

/** Staff download of a submission's file. */
export async function downloadSubmissionFileHandler(req: Request, res: Response): Promise<void> {
  const result = await filesService.getForSubmission(
    req.coreContext!.workspaceId,
    req.params.id,
    req.params.fileId,
  );
  if (result === 'notfound') {
    throw new NotFoundError(FILE_NOT_FOUND, ApiErrorCodes.file_not_found);
  }
  if (result === 'unavailable') {
    throw new ServiceUnavailableError(FILE_UNAVAILABLE, ApiErrorCodes.file_unavailable);
  }
  await sendStoredFile(res, result.record, result.file, 'attachment');
}

export async function deleteFileHandler(req: Request, res: Response): Promise<void> {
  const outcome = await filesService.deleteForCaller(req.params.id, resolveCaller(req));
  if (outcome === 'deleted') {
    res.status(204).end();
    return;
  }
  if (outcome === 'notfound') {
    throw new NotFoundError(FILE_NOT_FOUND, ApiErrorCodes.file_not_found);
  }
  throw accessDenial(req, FILE_ACCESS_DENIED, ApiErrorCodes.write_denied);
}
