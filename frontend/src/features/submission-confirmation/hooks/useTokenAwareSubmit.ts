/**
 * Enhanced submission writer that extracts access tokens from submit responses.
 *
 * This wrapper intercepts the submit response, extracts any access token,
 * and stores it in sessionStorage before returning the cleaned data.
 *
 * The token is NEVER returned in the response object to prevent accidental exposure.
 */

'use client';

import { useCallback } from 'react';
import { storeToken } from '../services/tokenStorage';
import { extractAndStripToken } from '../services/tokenExtraction';
import type { SubmissionWriteResponse } from '@/src/types/submissions';
import type { WriteOutcome } from '@/src/shared/api/dataContracts';

export interface TokenAwareSubmitOutcome {
  outcome: WriteOutcome<SubmissionWriteResponse>;
  tokenStored: boolean;
  tokenError?: string;
}

/**
 * Hook to process submit responses and extract tokens.
 */
export function useTokenAwareSubmit(submissionId: string) {
  /**
   * Process a submit response: extract token and store it, return cleaned data.
   */
  const processSubmitResponse = useCallback(
    (outcome: WriteOutcome<SubmissionWriteResponse>): TokenAwareSubmitOutcome => {
      console.log('[DEBUG] processSubmitResponse called with outcome:', outcome);
      
      if (outcome.status !== 'applied') {
        // No token for held or queued responses
        console.log('[DEBUG] Outcome not applied, skipping token storage');
        return { outcome, tokenStored: false };
      }

      const response = outcome.value;
      console.log('[DEBUG] Response from API:', {
        submissionAccessToken: response.submissionAccessToken,
        expiresAt: response.expiresAt,
      });
      
      const { token, cleanedResponse } = extractAndStripToken(
        response as Parameters<typeof extractAndStripToken>[0],
      );

      console.log('[DEBUG] Extracted token:', { token, expiresAtMs: token.expiresAtMs });

      let tokenStored = false;
      let tokenError: string | undefined;

      if (token.token && token.expiresAtMs) {
        // Attempt to store the token
        console.log('[DEBUG] Storing token in sessionStorage...');
        const stored = storeToken(submissionId, token.token, token.expiresAtMs);
        tokenStored = stored;
        console.log('[DEBUG] Token stored:', { tokenStored, submissionId });
        if (!stored) {
          tokenError = 'Failed to store token (storage unavailable)';
        }
      } else {
        console.log('[DEBUG] Token or expiresAtMs missing, not storing');
      }

      // Return outcome with cleaned response (no token leaked)
      return {
        outcome: {
          ...outcome,
          value: cleanedResponse as SubmissionWriteResponse,
        },
        tokenStored,
        tokenError,
      };
    },
    [submissionId],
  );

  return { processSubmitResponse };
}
