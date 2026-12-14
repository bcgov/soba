import type { RequestHandler } from 'express';

/** Tells crawlers not to index or follow responses on the mounted path. */
export const noIndex: RequestHandler = (_req, res, next) => {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  next();
};
