import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearSubmissionToken,
  readSubmissionToken,
  storeSubmissionToken,
} from '@/src/features/confirmation-screen/tokenStorage';

describe('submission token storage', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    clearSubmissionToken('one');
    clearSubmissionToken('two');
  });

  it('stores and clears tokens independently by submission', () => {
    const token = { token: 'token', expiresAt: '2099-01-01T00:00:00Z' };
    storeSubmissionToken('one', token);
    storeSubmissionToken('two', token);
    clearSubmissionToken('one');
    expect(readSubmissionToken('one')).toBeNull();
    expect(readSubmissionToken('two')).toEqual(token);
  });

  it('removes an expired or malformed token', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
      storeSubmissionToken('one', { token: 'token', expiresAt: '2026-01-01T00:00:00Z' });
      expect(readSubmissionToken('one')).toBeNull();
      expect(sessionStorage.getItem('submission-access-token:one')).toBeNull();
      storeSubmissionToken('two', { token: 'token', expiresAt: 'invalid' });
      expect(readSubmissionToken('two')).toBeNull();
      expect(sessionStorage.getItem('submission-access-token:two')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('uses the latest in-memory token when session storage writes fail', () => {
    const oldToken = { token: 'old', expiresAt: '2099-01-01T00:00:00Z' };
    const newToken = { token: 'new', expiresAt: '2099-01-01T00:00:00Z' };
    storeSubmissionToken('one', oldToken);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Storage full', 'QuotaExceededError');
    });

    storeSubmissionToken('one', newToken);
    storeSubmissionToken('two', newToken);
    expect(readSubmissionToken('one')).toEqual(newToken);
    expect(readSubmissionToken('two')).toEqual(newToken);
    clearSubmissionToken('one');
    expect(readSubmissionToken('one')).toBeNull();
    expect(readSubmissionToken('two')).toEqual(newToken);
  });

  it('discards an expired in-memory token when session storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Storage blocked', 'SecurityError');
    });
    storeSubmissionToken('one', { token: 'expired', expiresAt: '2000-01-01T00:00:00Z' });
    expect(readSubmissionToken('one')).toBeNull();
    expect(readSubmissionToken('one')).toBeNull();
  });

  it('does not retain tokens in server-side module state', () => {
    vi.stubGlobal('window', undefined);
    try {
      storeSubmissionToken('one', { token: 'token', expiresAt: '2099-01-01T00:00:00Z' });
    } finally {
      vi.unstubAllGlobals();
    }
    expect(readSubmissionToken('one')).toBeNull();
  });
});
