import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  storeToken,
  getToken,
  clearToken,
  hasToken,
  getTokenTimeRemaining,
  type StoredToken,
} from '@/src/features/submission-confirmation/services/tokenStorage';

describe('tokenStorage', () => {
  beforeEach(() => {
    // Mock sessionStorage
    const store: Record<string, string> = {};
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => store[key] ?? null,
      setItem: (key: string, value: string) => {
        store[key] = value;
      },
      removeItem: (key: string) => {
        delete store[key];
      },
      clear: () => {
        Object.keys(store).forEach((key) => delete store[key]);
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('storeToken', () => {
    it('stores token in sessionStorage', () => {
      const submissionId = 'sub-123';
      const token = 'token-value';
      const expiresAt = Date.now() + 60000;

      const result = storeToken(submissionId, token, expiresAt);

      expect(result).toBe(true);
      const stored = JSON.parse(
        sessionStorage.getItem(`soba_submission_access_token_${submissionId}`)!,
      );
      expect(stored).toEqual({ value: token, expiresAt });
    });

    it('returns false when storage is unavailable', () => {
      vi.stubGlobal('sessionStorage', {
        setItem: () => {
          throw new Error('QuotaExceededError');
        },
      });

      const result = storeToken('sub-123', 'token', Date.now() + 60000);
      expect(result).toBe(false);
    });
  });

  describe('getToken', () => {
    it('returns null when token does not exist', () => {
      const token = getToken('sub-nonexistent');
      expect(token).toBeNull();
    });

    it('returns valid token that has not expired', () => {
      const submissionId = 'sub-123';
      const tokenValue = 'token-value';
      const expiresAt = Date.now() + 60000; // 1 minute from now

      storeToken(submissionId, tokenValue, expiresAt);
      const token = getToken(submissionId);

      expect(token).toBe(tokenValue);
    });

    it('returns null when token has expired', () => {
      const submissionId = 'sub-123';
      const tokenValue = 'token-value';
      const expiresAt = Date.now() - 1000; // 1 second ago

      storeToken(submissionId, tokenValue, expiresAt);
      const token = getToken(submissionId);

      expect(token).toBeNull();
    });

    it('clears malformed tokens from storage', () => {
      const submissionId = 'sub-123';
      sessionStorage.setItem(
        `soba_submission_access_token_${submissionId}`,
        JSON.stringify({ invalidField: 'value' }),
      );

      const token = getToken(submissionId);

      expect(token).toBeNull();
      expect(sessionStorage.getItem(`soba_submission_access_token_${submissionId}`)).toBeNull();
    });

    it('clears tokens with wrong types from storage', () => {
      const submissionId = 'sub-123';
      sessionStorage.setItem(
        `soba_submission_access_token_${submissionId}`,
        JSON.stringify({ value: 123, expiresAt: 'not-a-number' }),
      );

      const token = getToken(submissionId);

      expect(token).toBeNull();
      expect(sessionStorage.getItem(`soba_submission_access_token_${submissionId}`)).toBeNull();
    });

    it('handles parse errors gracefully', () => {
      const submissionId = 'sub-123';
      sessionStorage.setItem(`soba_submission_access_token_${submissionId}`, 'not-json');

      const token = getToken(submissionId);

      expect(token).toBeNull();
    });
  });

  describe('clearToken', () => {
    it('removes token from sessionStorage', () => {
      const submissionId = 'sub-123';
      storeToken(submissionId, 'token-value', Date.now() + 60000);

      clearToken(submissionId);

      expect(sessionStorage.getItem(`soba_submission_access_token_${submissionId}`)).toBeNull();
    });

    it('handles errors when storage is unavailable', () => {
      vi.stubGlobal('sessionStorage', {
        removeItem: () => {
          throw new Error('Storage error');
        },
      });

      // Should not throw
      expect(() => clearToken('sub-123')).not.toThrow();
    });
  });

  describe('hasToken', () => {
    it('returns false when token does not exist', () => {
      const result = hasToken('sub-nonexistent');
      expect(result).toBe(false);
    });

    it('returns true when valid token exists', () => {
      const submissionId = 'sub-123';
      storeToken(submissionId, 'token-value', Date.now() + 60000);

      const result = hasToken(submissionId);

      expect(result).toBe(true);
    });

    it('returns false when token has expired', () => {
      const submissionId = 'sub-123';
      storeToken(submissionId, 'token-value', Date.now() - 1000);

      const result = hasToken(submissionId);

      expect(result).toBe(false);
    });
  });

  describe('getTokenTimeRemaining', () => {
    it('returns 0 when token does not exist', () => {
      const remaining = getTokenTimeRemaining('sub-nonexistent');
      expect(remaining).toBe(0);
    });

    it('returns remaining time when token is valid', () => {
      const submissionId = 'sub-123';
      const expiresAt = Date.now() + 30000; // 30 seconds from now

      storeToken(submissionId, 'token-value', expiresAt);
      const remaining = getTokenTimeRemaining(submissionId);

      // Should be close to 30000, allowing for test execution time
      expect(remaining).toBeGreaterThan(29000);
      expect(remaining).toBeLessThanOrEqual(30000);
    });

    it('returns 0 when token has expired', () => {
      const submissionId = 'sub-123';
      storeToken(submissionId, 'token-value', Date.now() - 1000);

      const remaining = getTokenTimeRemaining(submissionId);

      expect(remaining).toBe(0);
    });

    it('handles parse errors gracefully', () => {
      const submissionId = 'sub-123';
      sessionStorage.setItem(`soba_submission_access_token_${submissionId}`, 'not-json');

      const remaining = getTokenTimeRemaining(submissionId);

      expect(remaining).toBe(0);
    });
  });
});
