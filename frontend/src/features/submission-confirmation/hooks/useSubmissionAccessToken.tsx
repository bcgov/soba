/**
 * React context and hook for managing submission access tokens.
 *
 * The context provider wraps the confirmation page and manages token lifecycle:
 * - Stores tokens in sessionStorage during the component's mount
 * - Automatically clears tokens on unmount (tab close)
 * - Provides hook for child components to access and clear tokens
 *
 * This context-based approach prevents accidental token exposure through props,
 * logs, or other leakage vectors.
 */

'use client';

import {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { storeToken, getToken, clearToken, hasToken } from '../services/tokenStorage';

interface SubmissionAccessTokenContextValue {
  /** Get the access token for the submission, if valid */
  token: string | null;
  /** Whether a valid token exists (without retrieving it) */
  hasToken: boolean;
  /** Manually clear the token (normally done on unmount) */
  clearToken: () => void;
}

// Context created with undefined default; must use provider
const SubmissionAccessTokenContext = createContext<SubmissionAccessTokenContextValue | undefined>(
  undefined,
);

interface SubmissionAccessTokenProviderProps {
  submissionId: string;
  children: React.ReactNode;
  /** Token from the submit response, if any */
  initialToken?: string | null;
  /** Expiration time in ms, if token provided */
  expiresAtMs?: number;
}

/**
 * Provider component that manages token lifecycle for a submission.
 * Place at the top of the success/confirmation page to ensure tokens are cleared on navigation.
 */
export function SubmissionAccessTokenProvider({
  submissionId,
  children,
  initialToken,
  expiresAtMs,
}: Readonly<SubmissionAccessTokenProviderProps>) {
  // Track if WE (this provider instance) stored the token so we only clean up what we created
  const storedByThisProviderRef = useRef(false);
  // Force re-renders when token changes in sessionStorage
  const [tokenUpdateTrigger, setTokenUpdateTrigger] = useState(0);

  // Store initial token if provided, and set up cleanup
  useEffect(() => {
    if (initialToken && expiresAtMs) {
      storeToken(submissionId, initialToken, expiresAtMs);
      storedByThisProviderRef.current = true;
      // Trigger re-render to pick up newly stored token
      setTokenUpdateTrigger((prev) => prev + 1);
    }

    return () => {
      // Only clear tokens that THIS provider instance stored (from initialToken)
      // Do NOT clear tokens that existed before we mounted (e.g., from form submission)
      if (storedByThisProviderRef.current) {
        clearToken(submissionId);
        storedByThisProviderRef.current = false;
      }
    };
  }, [submissionId, initialToken, expiresAtMs]);

  const handleClearToken = useCallback(() => {
    clearToken(submissionId);
    storedByThisProviderRef.current = false;
  }, [submissionId]);

  const value: SubmissionAccessTokenContextValue = useMemo(
    () => ({
      token: getToken(submissionId),
      hasToken: hasToken(submissionId),
      clearToken: handleClearToken,
    }),
    [submissionId, handleClearToken, tokenUpdateTrigger],
  );

  return (
    <SubmissionAccessTokenContext.Provider value={value}>
      {children}
    </SubmissionAccessTokenContext.Provider>
  );
}

/**
 * Hook to access the submission access token and its lifecycle methods.
 * Must be used within a SubmissionAccessTokenProvider.
 */
export function useSubmissionAccessToken(): SubmissionAccessTokenContextValue {
  const context = useContext(SubmissionAccessTokenContext);
  if (!context) {
    throw new Error('useSubmissionAccessToken must be used within SubmissionAccessTokenProvider');
  }
  return context;
}
