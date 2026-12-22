import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { SWRConfig } from 'swr';

const availability = vi.hoisted(() => ({ check: vi.fn() }));

vi.mock('@/src/shared/featureFlags/featureAvailability', () => ({
  fetchFeatureAvailability: availability.check,
}));

import {
  hasConfirmationSettings,
  useConfirmationScreenAvailable,
} from '@/src/features/confirmation-screen/data/useConfirmationScreenAvailable';

const cache = new Map();

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <SWRConfig value={{ provider: () => cache, dedupingInterval: 0 }}>{children}</SWRConfig>
);

const scope = { workspaceId: 'ws1', formId: 'f1' };

const featuresOff = (...codes: string[]) =>
  availability.check.mockImplementation((code: string) => Promise.resolve(!codes.includes(code)));

describe('useConfirmationScreenAvailable', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    cache.clear();
  });

  it('asks only for confirmation-screen and notifications', async () => {
    featuresOff();

    const { result } = renderHook(() => useConfirmationScreenAvailable(scope), {
      wrapper,
    });

    await waitFor(() =>
      expect(result.current).toEqual({
        enabled: true,
        notifications: true,
      }),
    );

    expect(availability.check).toHaveBeenCalledTimes(2);

    expect(availability.check).toHaveBeenCalledWith('confirmation-screen', scope);

    expect(availability.check).toHaveBeenCalledWith('notifications', scope);
  });

  it('disables the Confirmation Screen when its feature is off', async () => {
    featuresOff('confirmation-screen');

    const { result } = renderHook(() => useConfirmationScreenAvailable(scope), {
      wrapper,
    });

    await waitFor(() =>
      expect(result.current).toEqual({
        enabled: false,
        notifications: true,
      }),
    );

    expect(hasConfirmationSettings(result.current)).toBe(false);
  });

  it('keeps Confirmation Screen available when notifications are off', async () => {
    featuresOff('notifications');

    const { result } = renderHook(() => useConfirmationScreenAvailable(scope), {
      wrapper,
    });

    await waitFor(() =>
      expect(result.current).toEqual({
        enabled: true,
        notifications: false,
      }),
    );

    expect(hasConfirmationSettings(result.current)).toBe(true);
  });

  it('asks again on each mount', async () => {
    featuresOff('confirmation-screen');

    const first = renderHook(() => useConfirmationScreenAvailable(scope), {
      wrapper,
    });

    await waitFor(() => expect(hasConfirmationSettings(first.result.current)).toBe(false));

    first.unmount();

    featuresOff();

    const second = renderHook(() => useConfirmationScreenAvailable(scope), {
      wrapper,
    });

    await waitFor(() => expect(hasConfirmationSettings(second.result.current)).toBe(true));
  });

  it('is undefined while loading and makes no requests without a scope', () => {
    availability.check.mockReturnValue(new Promise(() => undefined));

    const running = renderHook(() => useConfirmationScreenAvailable(scope), {
      wrapper,
    });

    expect(running.result.current).toBeUndefined();
    expect(hasConfirmationSettings(running.result.current)).toBeUndefined();

    const calls = availability.check.mock.calls.length;

    const none = renderHook(() => useConfirmationScreenAvailable(null), {
      wrapper,
    });

    expect(none.result.current).toEqual({
      enabled: false,
      notifications: false,
    });

    expect(hasConfirmationSettings(none.result.current)).toBe(false);
    expect(availability.check).toHaveBeenCalledTimes(calls);
  });
});
