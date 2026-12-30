import { createHmac } from 'node:crypto';
import { ApiErrorCodes } from '@soba/lib';
import { env } from '../../core/config/env';
import type { TurnstileProof } from '../../core/db/repos/turnstileSpentTokenRepo';
import { ForbiddenError, ServiceUnavailableError } from '../../core/errors';
import { HttpClient, HttpClientError, HttpClientTimeoutError } from '../../core/http/httpClient';
import { log } from '../../core/logging';
import { configurationIssues } from './readiness';
import { isTestSecret } from './testKeys';

const unavailable = () =>
  new ServiceUnavailableError(
    'Bot verification is not available',
    ApiErrorCodes.turnstile_unavailable,
  );
const failed = () =>
  new ForbiddenError('Bot verification failed. Please try again.', ApiErrorCodes.turnstile_failed);

let reported = false;
export function requireTurnstileSettings() {
  const settings = env.getTurnstileSettings();
  const issues = configurationIssues(settings);
  if (issues.length || !settings.secretKey) {
    if (!reported) log.error({ issues }, 'Invalid Turnstile configuration');
    reported = true;
    throw unavailable();
  }
  reported = false;
  return { ...settings, secretKey: settings.secretKey };
}

interface VerificationInput {
  token: string;
  formId: string;
  submissionId: string;
}

async function siteverify(
  { token, submissionId, formId }: VerificationInput,
  secret: string,
  timeoutMs: number,
) {
  try {
    const http = new HttpClient({ baseUrl: 'https://challenges.cloudflare.com', timeoutMs });
    const response = await http.postJsonForBinary('/turnstile/v0/siteverify', {
      secret,
      response: token,
      idempotency_key: submissionId,
    });
    const result = JSON.parse(response.data.toString('utf8')) as Record<string, unknown>;
    if (!result || typeof result.success !== 'boolean') throw unavailable();
    return result;
  } catch (error) {
    log.warn(
      {
        formId,
        status: error instanceof HttpClientError ? error.status : undefined,
        timedOut: error instanceof HttpClientTimeoutError,
      },
      'Turnstile verification unavailable',
    );
    throw unavailable();
  }
}

export async function verifyTurnstileToken(input: VerificationInput): Promise<TurnstileProof> {
  const { secretKey, hostnames, verifyTimeoutMs } = requireTurnstileSettings();
  const { token, formId, submissionId } = input;
  if (typeof token !== 'string' || !token.trim() || token.length > 2048) throw failed();
  const result = await siteverify(input, secretKey, verifyTimeoutMs);
  const test = isTestSecret(secretKey);
  const hostname = typeof result.hostname === 'string' ? result.hostname.toLowerCase() : '';
  const actionMismatch = !test && result.action !== 'soba_open';
  const cdataMismatch = !test && result.cdata !== formId.toLowerCase();
  const hostnameMismatch =
    !test && !hostnames.some((h) => hostname === h || hostname.endsWith('.' + h));
  if (result.success !== true || actionMismatch || cdataMismatch || hostnameMismatch) {
    const codes: unknown = result['error-codes'];
    const errorCodes = Array.isArray(codes)
      ? codes.filter((code) => typeof code === 'string' && /^[a-z-]{1,64}$/.test(code))
      : [];
    log.warn(
      { formId, errorCodes, actionMismatch, cdataMismatch, hostnameMismatch },
      'Turnstile verification failed',
    );
    throw failed();
  }

  const hash = createHmac('sha256', secretKey).update('soba-turnstile:').update(token);
  // Cloudflare reuses the same dummy token for every test submission.
  if (test) hash.update(':').update(submissionId);
  const timestamp =
    typeof result.challenge_ts === 'string' ? Date.parse(result.challenge_ts) : Number.NaN;
  return {
    tokenId: hash.digest('hex'),
    expiresAt: new Date((Number.isFinite(timestamp) ? timestamp : Date.now()) + 300_000),
  };
}
