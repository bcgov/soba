import type { Request, RequestHandler, Response } from 'express';

/** Run a middleware that always calls next, as a promise. */
export const runMiddleware = (
  handler: RequestHandler,
  req: Request,
  res: Response,
): Promise<void> =>
  new Promise((resolve, reject) => {
    handler(req, res, (err?: unknown) => {
      if (!err) resolve();
      else reject(err instanceof Error ? err : new Error('Middleware failed', { cause: err }));
    });
  });
