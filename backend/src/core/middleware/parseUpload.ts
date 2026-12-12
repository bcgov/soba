import { createWriteStream } from 'node:fs';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Request, RequestHandler } from 'express';
import multer, { MulterError } from 'multer';
import { ApiErrorCodes } from '@soba/lib';
import { PayloadTooLargeError, ValidationError } from '../errors';
import { log } from '../logging';
import { mapInOrder } from '../inOrder';
import type {
  TempResource,
  TempStorageAdapter,
} from '../integrations/temp-storage/TempStorageAdapter';

/** Minimal shape of a multer memory-storage file (this project has no @types/multer). */
export interface UploadedFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

/** A file parseUploadToTemp wrote to temp storage. The caller removes it. */
export interface StagedUpload {
  originalname: string;
  mimetype: string;
  size: number;
  staged: TempResource;
}

/** Name prefix of an upload in temp storage. */
export const UPLOAD_TEMP_PREFIX = 'upload';

/**
 * Longest file name, in UTF-8 bytes, an upload may give. It is stored and sent back in a download
 * header.
 */
export const MAX_FILE_NAME_BYTES = 255;

/** The file name, or a 400 when it is longer than MAX_FILE_NAME_BYTES. */
export const checkedFileName = (name: string): string => {
  if (Buffer.byteLength(name, 'utf8') > MAX_FILE_NAME_BYTES) {
    throw new ValidationError(
      `File name is longer than ${MAX_FILE_NAME_BYTES} bytes`,
      ApiErrorCodes.upload_invalid,
    );
  }
  return name;
};

function firstFile<T>(req: Request): T {
  const uploaded = (req as Request & { files?: T[] }).files?.[0];
  if (!uploaded) throw new ValidationError('no file', ApiErrorCodes.upload_invalid);
  return uploaded;
}

/** The file parseUpload read from the request. */
export function getUploadedFile(req: Request): UploadedFile {
  return firstFile<UploadedFile>(req);
}

/** The file parseUploadToTemp staged for the request. */
export function getStagedUpload(req: Request): StagedUpload {
  return firstFile<StagedUpload>(req);
}

/**
 * Remove what parseUploadToTemp staged for the request, whatever happened after the parse. Never
 * throws: a failure is logged, and the sweep removes the file later.
 */
export async function removeStagedUploads(
  req: Request,
  temp: () => TempStorageAdapter,
): Promise<void> {
  const { files } = req as Request & { files?: unknown };
  if (!Array.isArray(files)) return;
  await mapInOrder(files as Partial<StagedUpload>[], async ({ staged }) => {
    if (!staged) return;
    try {
      await temp().remove(staged);
    } catch (err) {
      log.warn({ err }, 'Upload not removed from temp storage');
    }
  });
}

/** Temp storage refused the write: a server fault, so a 500 rather than a malformed body. */
class StagingError extends Error {
  constructor(cause: unknown) {
    super('Upload could not be written to temp storage', { cause });
  }
}

// Errors the temp write raised before the body failed. pipeline hands the same error to the file
// stream, so multer may hear it from there first.
const stagingFailures = new WeakSet<object>();

// What multer hands a storage engine, and what the engine answers.
interface EngineFile {
  stream: Readable;
  path?: string;
  staged?: TempResource;
}
type EngineCallback = (err: Error | null, info?: { staged: TempResource; size: number }) => void;

/**
 * multer storage that writes each file to temp storage as it arrives. The handle goes on the file
 * before the write starts: multer removes a file it is aborting only once it has a path. A failed
 * write removes its own file.
 */
function tempStorageEngine(temp: () => TempStorageAdapter) {
  return {
    _handleFile(_req: Request, file: EngineFile, cb: EngineCallback): void {
      let adapter: TempStorageAdapter;
      let staged: TempResource;
      try {
        adapter = temp();
        staged = adapter.reserve({ prefix: UPLOAD_TEMP_PREFIX });
      } catch (err) {
        cb(new StagingError(err));
        return;
      }
      file.path = staged.path;
      file.staged = staged;
      const out = createWriteStream(staged.path);
      let bodyFailed = false;
      file.stream.once('error', () => {
        bodyFailed = true;
      });
      out.once('error', (err) => {
        if (!bodyFailed) stagingFailures.add(err);
      });
      pipeline(file.stream, out).then(
        () => cb(null, { staged, size: out.bytesWritten }),
        async (err: Error) => {
          await adapter.remove(staged).catch((removeErr: unknown) => {
            log.warn({ err: removeErr }, 'Failed upload not removed from temp storage');
          });
          cb(err);
        },
      );
    },

    _removeFile(_req: Request, file: EngineFile, cb: (err: Error | null) => void): void {
      if (!file.staged) {
        cb(null);
        return;
      }
      temp()
        .remove(file.staged)
        .then(() => cb(null), cb);
    },
  };
}

function toUploadError(err: unknown): Error {
  if (err instanceof StagingError) return err;
  if (typeof err === 'object' && err !== null && stagingFailures.has(err)) {
    return new StagingError(err);
  }
  if (err instanceof MulterError) {
    // multer has no type declarations here, so instanceof doesn't narrow.
    const { code, message } = err as { code: string; message: string };
    return code === 'LIMIT_FILE_SIZE'
      ? new PayloadTooLargeError(message, ApiErrorCodes.file_too_large)
      : new ValidationError(message, ApiErrorCodes.upload_invalid);
  }
  // Busboy's parse errors (missing boundary, truncated body) reach us as plain Errors.
  return new ValidationError('Malformed multipart body', ApiErrorCodes.upload_invalid);
}

function withUploadErrors(upload: RequestHandler): RequestHandler {
  return (req, res, next) => {
    let settled = false;
    upload(req, res, (err?: unknown) => {
      // multer can call back again when the client drops after a header parse failure.
      if (settled) return;
      settled = true;
      if (!err) {
        next();
        return;
      }
      if (req.destroyed) {
        log.warn({ err }, 'Upload interrupted before the body was read');
      }
      next(toUploadError(err));
    });
  };
}

/** One file under any field name; `storage` decides where the file goes. */
const oneFileUpload = (storage: unknown, maxFileBytes: number): RequestHandler =>
  multer({
    storage,
    // Text fields are held in memory; keep field count and size small.
    limits: { fileSize: maxFileBytes, files: 1, fields: 20, fieldSize: 64 * 1024, parts: 21 },
    // Browsers send UTF-8 filenames; multer decodes them as latin1 unless told otherwise.
    defParamCharset: 'utf8',
  }).any();

/** Parse a multipart upload of one file into memory, under any file field name. */
export const parseUpload = (maxFileBytes: number): RequestHandler =>
  withUploadErrors(oneFileUpload(multer.memoryStorage(), maxFileBytes));

/**
 * Parse a multipart upload of one file into temp storage, under any file field name. A failed parse
 * leaves no file; after a successful one the caller removes it.
 */
export const parseUploadToTemp = (
  maxFileBytes: number,
  temp: () => TempStorageAdapter,
): RequestHandler => withUploadErrors(oneFileUpload(tempStorageEngine(temp), maxFileBytes));
