import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from '@/app/health/route';

describe('GET /health', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('answers OK and nothing else, without calling the backend', async () => {
    const fetchSpy = vi.fn().mockRejectedValue(new Error('backend down'));
    vi.stubGlobal('fetch', fetchSpy);

    const response = GET();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'OK' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
