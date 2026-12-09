'use client';

import { useCallback, useState } from 'react';
import { useKeycloak } from '@/lib/hooks/useKeycloak';
import { useCallToken } from '@/src/shared/api/callToken';
import {
  getSubmitSubmission,
  getSubmitSubmissionData,
  getSubmitSubmissionSchema,
} from '@/src/shared/api/sobaApi';
import { useMaybeAuthedSWR } from '@/src/shared/api/useAuthedSWR';
import { classifyDataError } from '@/src/shared/api/dataError';
import { useSubmissionAccessToken } from '@/src/features/submission-confirmation/hooks/useSubmissionAccessToken';
import { getToken } from '@/src/features/submission-confirmation/services/tokenStorage';
import type { Resource } from '@/src/shared/api/dataContracts';

type SubmitSubmission = Awaited<ReturnType<typeof loadSubmitSubmission>>;

async function loadSubmitSubmission(
  token: string | undefined,
  submissionId: string,
  accessToken?: string,
) {
  // Submit-mode: read through the submit APIs regardless of sign-in so participants who are not
  // workspace members can still view.
  // Note: Access token (from sessionStorage) is passed through options if available
  const options = accessToken ? { headers: { 'X-Submission-Token': accessToken } } : {};
  const submission = await getSubmitSubmission(token, submissionId, options);
  const [schema, content] = await Promise.all([
    getSubmitSubmissionSchema(token, submissionId, options),
    getSubmitSubmissionData(token, submissionId, options),
  ]);
  return { submission, schema, content };
}

/** The confirmation read: works signed in or anonymously for a participant on the submission. */
export function useSubmitSubmission(submissionId: string): Resource<SubmitSubmission> {
  const { token, initializing, initStarted } = useKeycloak();
  const { tokenFor } = useCallToken();
  // Pinned once signed in: after the session ends a read fails as ended rather than going out
  // anonymously.
  const [signedInHere, setSignedInHere] = useState(false);
  if (token && !signedInHere) setSignedInHere(true);
  const signedIn = signedInHere || !!token;

  // Get access token from context (when available) for anonymous users on confirmation screen.
  // Fall back to direct sessionStorage access if provider context is not available (e.g., in tests).
  let accessToken: string | undefined;
  try {
    const contextToken = useSubmissionAccessToken();
    accessToken = !signedIn ? (contextToken.token ?? undefined) : undefined;
  } catch {
    // Provider not available; try direct sessionStorage access as fallback
    if (!signedIn) {
      const tokenValue = getToken(submissionId);
      accessToken = tokenValue ?? undefined;
    }
  }

  // Wait for Keycloak to answer before reading. Before init, "no token" is the default rather than
  // an answer. The identity is part of the key so signing in does not read the anonymous copy.
  const ready = initStarted && !initializing && !!submissionId;

  const { data, error, isLoading, mutate } = useMaybeAuthedSWR(
    ready
      ? ['submit-submission', submissionId, signedIn ? 'user' : 'anonymous', accessToken]
      : null,
    () => loadSubmitSubmission(tokenFor(signedIn), submissionId, accessToken),
  );

  const refresh = useCallback(async () => {
    await mutate();
  }, [mutate]);

  return {
    data: data ?? null,
    // No read runs until Keycloak answers; report loading so the view does not flash "not found".
    isLoading: !ready || isLoading,
    error: error ? classifyDataError(error) : null,
    refresh,
  };
}
