import {
  readSessionValue,
  removeSessionValues,
  writeSessionValue,
} from '@/src/shared/storage/sessionStore';

export type SubmissionAccessToken = { token: string; expiresAt: string };

const keyFor = (submissionId: string) => `submission-access-token:${submissionId}`;

export function clearSubmissionToken(submissionId: string): void {
  const key = keyFor(submissionId);
  removeSessionValues((storedKey) => storedKey === key);
}

export function storeSubmissionToken(submissionId: string, value: SubmissionAccessToken): void {
  writeSessionValue(keyFor(submissionId), value);
}

export function readSubmissionToken(submissionId: string): SubmissionAccessToken | null {
  const value = readSessionValue<SubmissionAccessToken>(keyFor(submissionId));
  if (
    !value ||
    typeof value.token !== 'string' ||
    !value.token ||
    typeof value.expiresAt !== 'string' ||
    !Number.isFinite(Date.parse(value.expiresAt)) ||
    Date.parse(value.expiresAt) <= Date.now()
  ) {
    clearSubmissionToken(submissionId);
    return null;
  }
  return value;
}

export const isSubmissionTokenExpired = (value: SubmissionAccessToken): boolean =>
  Date.parse(value.expiresAt) <= Date.now();
