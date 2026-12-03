/**
 * Enhanced submission read API layer that automatically injects the access token.
 *
 * This hook wraps the standard submission data fetches (read-only operations)
 * and automatically adds the X-Submission-Token header when a token is available.
 *
 * Token is ONLY injected for:
 * - getSubmitSubmission (metadata)
 * - getSubmitSubmissionData (answers document)
 * - getSubmitSubmissionSchema (form schema)
 *
 * NOT injected for other operations (create, update, delete, review, etc.)
 */

'use client';

import { useCallback } from 'react';
import { sobaFetch } from '@/src/shared/api/sobaFetch';
import { parseJson } from '@/src/shared/api/sobaHelpers';
import { useCallToken } from '@/src/shared/api/callToken';
import type { SobaFetchOptions } from '@/src/shared/api/sobaFetch';
import type {
  SubmitSubmissionResponse,
} from '@/src/types/submissions';
import type {
  SubmissionDataDocument,
} from '@/src/types/forms';
import { useSubmissionAccessToken } from '../hooks/useSubmissionAccessToken';
import { FormType } from '@formio/react';

/**
 * Request options for submission read operations.
 */
export interface SubmissionReadOptions extends Omit<SobaFetchOptions, 'json' | 'form'> {
  /** Whether to authenticate with Keycloak token (for logged-in users) */
  authenticated?: boolean;
}

/**
 * Hook providing submission data reads with automatic token injection.
 */
export function useSubmissionDataWithToken(submissionId: string) {
  const { token: accessToken } = useSubmissionAccessToken();
  const { tokenFor } = useCallToken();

  /**
   * Helper to inject token into headers if available.
   */
  const withTokenHeader = useCallback(
    (options: SubmissionReadOptions = {}): SobaFetchOptions => {
      const headers = { ...options.headers };
      if (accessToken) {
        headers['X-Submission-Token'] = accessToken;
      }
      return { ...options, headers };
    },
    [accessToken],
  );

  /**
   * Read submission metadata (accessible anonymously with token or as form member).
   */
  const readSubmission = useCallback(
    async (options: SubmissionReadOptions = {}): Promise<SubmitSubmissionResponse> => {
      const token = options.authenticated ? tokenFor(true) : undefined;
      const response = await sobaFetch(`/submit/submissions/${submissionId}`, {
        token,
        ...withTokenHeader(options),
      });
      return parseJson<SubmitSubmissionResponse>(response);
    },
    [submissionId, tokenFor, withTokenHeader],
  );

  /**
   * Read submission answers data (accessible anonymously with token or as form member).
   */
  const readSubmissionData = useCallback(
    async (options: SubmissionReadOptions = {}): Promise<SubmissionDataDocument | null> => {
      const token = options.authenticated ? tokenFor(true) : undefined;
      const response = await sobaFetch(`/submit/submissions/${submissionId}/data`, {
        token,
        ...withTokenHeader(options),
      });
      if (response.status === 404) return null;
      return parseJson<SubmissionDataDocument>(response);
    },
    [submissionId, tokenFor, withTokenHeader],
  );

  /**
   * Read submission form schema (accessible anonymously with token or as form member).
   */
  const readSubmissionSchema = useCallback(
    async (options: SubmissionReadOptions = {}): Promise<FormType | null> => {
      const token = options.authenticated ? tokenFor(true) : undefined;
      const response = await sobaFetch(`/submit/submissions/${submissionId}/schema`, {
        token,
        ...withTokenHeader(options),
      });
      if (response.status === 404) return null;
      return parseJson<FormType>(response);
    },
    [submissionId, tokenFor, withTokenHeader],
  );

  return {
    readSubmission,
    readSubmissionData,
    readSubmissionSchema,
    hasToken: !!accessToken,
  };
}
