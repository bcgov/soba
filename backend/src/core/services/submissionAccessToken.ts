import { env } from '../config/env';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';

export function generate(
  submissionId: string,
  actorId: string,
  issuedAt: Date,
): { token: string; expiresAt: Date } | null {
  const expiresAt = new Date(issuedAt.getTime() + env.getSubmissionAccessTokenLifetimeMs());
  const expiryMs = expiresAt.getTime();
  if (expiryMs <= Date.now()) {
    return null;
  }
  const payload = `${submissionId}|${actorId}|${expiryMs}`;
  const hexHmac = createHmac('sha256', env.getSubmissionAccessTokenSecret())
    .update(payload)
    .digest('hex');
  // Format: ${submissionId}.${expiryMs}.${hexHmac}. The HMAC-SHA256 covers ${submissionId}|${actorId}|${expiryMs}. actorId is the signed in user's id or the public user's, and isn't in the token.
  const token = `${submissionId}.${expiryMs}.${hexHmac}`;
  return { token, expiresAt };
}

export function validate(token: string, submissionId: string, actorId: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 3) {
    return false;
  }
  const [tokenSubmissionId, expiryMsStr, hexHmac] = parts;
  // Must be the same submission
  if (tokenSubmissionId !== submissionId) {
    return false;
  }
  // Expiry must be a positive whole-number that is not yet passed
  const expiryMs = Number.parseInt(expiryMsStr, 10);
  if (Number.isNaN(expiryMs) || expiryMs <= Date.now() || expiryMs <= 0) {
    return false;
  }
  // crypto.timingSafeEqual match on buffers
  const hexHmacBuffer = Buffer.from(hexHmac, 'hex');
  const payload = `${submissionId}|${actorId}|${expiryMs}`;
  const expectedHexHmac = createHmac('sha256', env.getSubmissionAccessTokenSecret())
    .update(payload)
    .digest('hex');
  const expectedHexHmacBuffer = Buffer.from(expectedHexHmac, 'hex');
  return (
    hexHmacBuffer.length === expectedHexHmacBuffer.length &&
    timingSafeEqual(hexHmacBuffer, expectedHexHmacBuffer)
  );
}

/*
 * Reads the submission access token from the request headers.
 * Returns the trimmed X-Submission-Token header
 */
export function readSubmissionAccessToken(req: Request): string | null {
  const token = req.headers['x-submission-token'];
  return typeof token === 'string' ? token.trim() : null;
}
