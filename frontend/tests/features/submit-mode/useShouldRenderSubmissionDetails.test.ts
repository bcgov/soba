import { describe, it, expect } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useShouldRenderSubmissionDetails } from '@/src/features/submit-mode/data/useShouldRenderSubmissionDetails';

describe('useShouldRenderSubmissionDetails', () => {
  it('returns true when hideSubmissionContentOnSuccess is false', () => {
    const { result } = renderHook(() => useShouldRenderSubmissionDetails(false));
    expect(result.current).toBe(true);
  });

  it('returns false when hideSubmissionContentOnSuccess is true', () => {
    const { result } = renderHook(() => useShouldRenderSubmissionDetails(true));
    expect(result.current).toBe(false);
  });

  it('updates when hideSubmissionContentOnSuccess changes from false to true', () => {
    const { result, rerender } = renderHook(
      ({ hide }: { hide: boolean }) => useShouldRenderSubmissionDetails(hide),
      { initialProps: { hide: false } },
    );
    expect(result.current).toBe(true);

    rerender({ hide: true });
    expect(result.current).toBe(false);
  });

  it('updates when hideSubmissionContentOnSuccess changes from true to false', () => {
    const { result, rerender } = renderHook(
      ({ hide }: { hide: boolean }) => useShouldRenderSubmissionDetails(hide),
      { initialProps: { hide: true } },
    );
    expect(result.current).toBe(false);

    rerender({ hide: false });
    expect(result.current).toBe(true);
  });
});
