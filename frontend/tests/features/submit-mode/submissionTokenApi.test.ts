import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  emailSubmitSubmissionCopy,
  getSubmitSubmission,
  getSubmitSubmissionData,
  getSubmitSubmissionSchema,
} from '@/src/shared/api/sobaApiSubmit';

describe('submission access header', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends the header on each supported request only when provided', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(
        async () => new Response('{}', { headers: { 'Content-Type': 'application/json' } }),
      );
    vi.stubGlobal('fetch', fetchMock);
    const calls = [
      (token?: string) => getSubmitSubmission(undefined, 's1', token),
      (token?: string) => getSubmitSubmissionData(undefined, 's1', token),
      (token?: string) => getSubmitSubmissionSchema(undefined, 's1', token),
      (token?: string) => emailSubmitSubmissionCopy(undefined, 's1', 'a@example.com', token),
    ];
    for (const call of calls) {
      await call('access');
      await call();
    }
    for (let i = 0; i < fetchMock.mock.calls.length; i += 2) {
      expect(fetchMock.mock.calls[i][1].headers['X-Submission-Token']).toBe('access');
      expect(fetchMock.mock.calls[i + 1][1].headers).not.toHaveProperty('X-Submission-Token');
    }
  });
});
