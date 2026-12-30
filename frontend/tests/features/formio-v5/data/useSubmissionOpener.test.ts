import { renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { useSubmissionOpener } from '@/src/features/formio-v5/data/useSubmissionOpener';
import { sobaFetch } from '@/src/shared/api/sobaFetch';
vi.mock('@/src/shared/api/callToken', () => ({
  useCallToken: () => ({ tokenFor: () => undefined }),
}));
vi.mock('@/src/shared/api/sobaApi', () => import('@/src/shared/api/sobaApiSubmit'));
vi.mock('@/src/shared/api/sobaFetch', () => ({ sobaFetch: vi.fn() }));

const send = vi.mocked(sobaFetch);
const version = { formVersionId: 'v1', schemaHash: 'hash' };
const success = () => Response.json({ headRevisionId: 'head', versionNo: 1 });
function open() {
  const token = vi.fn().mockResolvedValueOnce('first').mockResolvedValueOnce('second');
  const { result } = renderHook(() => useSubmissionOpener('form', 'id', false, token));
  return result.current.open(version);
}
beforeEach(() => {
  send.mockReset();
});
it.each(['turnstile_required', 'turnstile_failed'])(
  'retries %s with a fresh token in the JSON body',
  async (code) => {
    send
      .mockResolvedValueOnce(Response.json({ code }, { status: 403 }))
      .mockResolvedValueOnce(success());
    await expect(open()).resolves.toEqual({ head: 'head', versionNo: 1 });
    expect(send.mock.calls.map(([, opts]) => opts?.json)).toEqual(
      ['first', 'second'].map((turnstileToken) => ({
        id: 'id',
        formId: 'form',
        formVersionId: 'v1',
        turnstileToken,
      })),
    );
  },
);
it('propagates a second rejection', async () => {
  for (let i = 0; i < 2; i++)
    send.mockResolvedValueOnce(Response.json({ code: 'turnstile_failed' }, { status: 403 }));
  await expect(open()).rejects.toMatchObject({ code: 'turnstile_failed' });
  expect(send).toHaveBeenCalledTimes(2);
});
it('gets a fresh token for a replacement version', async () => {
  send
    .mockResolvedValueOnce(Response.json({ code: 'version_not_published' }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ publishedVersionId: 'v2' }))
    .mockResolvedValueOnce(Response.json({ ...version, formVersionId: 'v2' }))
    .mockResolvedValueOnce(success());
  await open();
  expect(send.mock.calls[3][1]?.json).toMatchObject({
    formVersionId: 'v2',
    turnstileToken: 'second',
  });
});
