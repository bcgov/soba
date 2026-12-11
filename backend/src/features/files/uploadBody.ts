import type { Request, Response } from 'express';
import { env } from '../../core/config/env';

// Room for the 20 x 64 KB multipart text fields and part headers beyond the file itself.
const MAX_MULTIPART_OVERHEAD_BYTES = 2 * 1024 * 1024;

export const maxFileBytes = env.getFilesMaxFileSizeMb() * 1024 * 1024;
const maxBodyBytes = maxFileBytes + MAX_MULTIPART_OVERHEAD_BYTES;

const declaredLength = (req: Request): number => Number(req.headers['content-length']);

/** True when the declared Content-Length is more than an allowed upload can need. */
export function declaresOversizedBody(req: Request): boolean {
  const length = declaredLength(req);
  return Number.isFinite(length) && length > maxBodyBytes;
}

/**
 * Before answering without reading the body: keep the connection for a body of an allowed declared
 * size, which Node then reads and discards, and close it for a larger or undeclared one. Browsers
 * read no response until their upload ends, and a proxy stops forwarding once the pod closes, so a
 * close leaves the browser waiting for the proxy's timeout.
 */
export function closeUnlessDrainable(req: Request, res: Response): void {
  const length = declaredLength(req);
  if (!Number.isFinite(length) || length > maxBodyBytes) {
    res.setHeader('Connection', 'close');
  }
}
