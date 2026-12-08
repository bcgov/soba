/**
 * Session storage management for submission access tokens.
 *
 * Tokens are stored in sessionStorage keyed by submission ID, never in localStorage.
 * This service provides type-safe access and automatic cleanup on tab close.
 */

export type StoredToken = {
  value: string;
  expiresAt: number; // Unix milliseconds
};

const STORAGE_KEY_PREFIX = 'soba_submission_access_token_';

/**
 * Get the storage key for a submission ID.
 */
function getStorageKey(submissionId: string): string {
  return `${STORAGE_KEY_PREFIX}${submissionId}`;
}

/**
 * Store an access token in sessionStorage for a specific submission.
 * Returns false if storage is unavailable (e.g., in private browsing).
 */
export function storeToken(submissionId: string, token: string, expiresAtMs: number): boolean {
  try {
    const stored: StoredToken = { value: token, expiresAt: expiresAtMs };
    const key = getStorageKey(submissionId);
    console.log('[DEBUG] storeToken: storing with key', key, 'and value:', stored);
    sessionStorage.setItem(key, JSON.stringify(stored));
    console.log('[DEBUG] storeToken: successfully stored. sessionStorage now contains:', sessionStorage.getItem(key));
    return true;
  } catch (err) {
    // Storage unavailable (private browsing, quota exceeded, etc.)
    console.error('[DEBUG] storeToken: failed to store token:', err);
    return false;
  }
}

/**
 * Retrieve a valid token from sessionStorage for a submission.
 * Returns null if the token is missing, expired, or malformed.
 */
export function getToken(submissionId: string): string | null {
  try {
    const key = getStorageKey(submissionId);
    const data = sessionStorage.getItem(key);
    if (!data) return null;

    const stored = JSON.parse(data) as unknown;
    if (!stored || typeof stored !== 'object' || !('value' in stored) || !('expiresAt' in stored)) {
      // Malformed; clear it
      sessionStorage.removeItem(key);
      return null;
    }

    const { value, expiresAt } = stored as Record<string, unknown>;
    if (typeof value !== 'string' || typeof expiresAt !== 'number') {
      // Wrong types; clear it
      sessionStorage.removeItem(key);
      return null;
    }

    // Check expiry
    if (Date.now() >= expiresAt) {
      sessionStorage.removeItem(key);
      return null;
    }

    return value;
  } catch {
    // Parse error or other issue; ignore
    return null;
  }
}

/**
 * Remove a token from sessionStorage for a submission.
 */
export function clearToken(submissionId: string): void {
  try {
    sessionStorage.removeItem(getStorageKey(submissionId));
  } catch {
    // Ignore removal errors
  }
}

/**
 * Check if a valid token exists for a submission without retrieving it.
 */
export function hasToken(submissionId: string): boolean {
  return getToken(submissionId) !== null;
}

/**
 * Get the remaining lifetime of a token in milliseconds, or 0 if expired/missing.
 */
export function getTokenTimeRemaining(submissionId: string): number {
  try {
    const key = getStorageKey(submissionId);
    const data = sessionStorage.getItem(key);
    if (!data) return 0;

    const stored = JSON.parse(data) as unknown;
    if (typeof stored === 'object' && stored !== null && 'expiresAt' in stored) {
      const expiresAt = (stored as Record<string, unknown>).expiresAt;
      if (typeof expiresAt === 'number') {
        return Math.max(0, expiresAt - Date.now());
      }
    }
  } catch {
    // Ignore errors
  }
  return 0;
}
