import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearSubmissionToken,
  readSubmissionToken,
  storeSubmissionToken,
} from '@/src/features/submission-confirmation/tokenStorage';

describe('submission token storage', () => {
  beforeEach(() => sessionStorage.clear());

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
});
