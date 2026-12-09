/**
 * Utilities for extracting and managing submission access tokens from API responses.
 *
 * The backend returns the access token in the response body when all conditions are met:
 * - Unauthenticated user
 * - Public form
 * - Final (non-draft) submission
 * - URL sharing is disabled for the form
 *
 * This utility:
 * - Extracts the token from the response
 * - Removes it from the visible data to prevent accidental exposure
 * - Returns both the cleaned data and the token for separate handling
 */

export const SUBMISSION_TOKEN_FIELD = 'submissionAccessToken';

/**
 * Response from submitSobaFormSubmission that may include a token.
 */
export interface SubmissionWriteResponseWithToken {
  submissionAccessToken?: string;
  expiresAt?: number;
  [key: string]: unknown;
}

/**
 * Result of token extraction.
 */
export interface ExtractedToken {
  token: string | null;
  expiresAtMs: number | null;
}

/**
 * Extract the submission access token from a submit response and remove it from the data.
 *
 * This ensures the token is never accidentally:
 * - Logged or telemetered
 * - Stored in state management
 * - Returned to consumers who don't explicitly handle it
 *
 * Returns null for token/expiry if either is missing (both must be present to be valid).
 *
 * @param response The response from submitSobaFormSubmission
 * @returns Object with token, expiry time, and cleaned response data
 */
export function extractAndStripToken(response: SubmissionWriteResponseWithToken): {
  token: ExtractedToken;
  cleanedResponse: SubmissionWriteResponseWithToken;
} {
  // Both token and expiry must be present to consider it valid
  const hasValidToken = !!response.submissionAccessToken && !!response.expiresAt;
  const token: string | null = hasValidToken ? (response.submissionAccessToken ?? null) : null;
  const expiresAtMs: number | null = hasValidToken ? (response.expiresAt ?? null) : null;

  // Create a copy without the sensitive token fields (using rest to strip them)
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { submissionAccessToken, expiresAt, ...cleanedResponse } = response;

  return {
    token: { token, expiresAtMs },
    cleanedResponse: cleanedResponse as SubmissionWriteResponseWithToken,
  };
}

/**
 * Check if a response contains a valid token.
 */
export function hasSubmissionToken(response: SubmissionWriteResponseWithToken): boolean {
  return !!(response.submissionAccessToken && response.expiresAt);
}
