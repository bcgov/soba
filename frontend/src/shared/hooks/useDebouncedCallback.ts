'use client';

import { useCallback, useEffect, useRef } from 'react';

/** Runs `callback` once calls to `run` have paused for `delayMs`; `cancel` drops a pending run. */
export function useDebouncedCallback<A extends unknown[]>(
  callback: (...args: A) => void,
  delayMs: number,
) {
  const latest = useRef(callback);
  useEffect(() => {
    latest.current = callback;
  });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const cancel = useCallback(() => clearTimeout(timer.current), []);
  const run = useCallback(
    (...args: A) => {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => latest.current(...args), delayMs);
    },
    [delayMs],
  );
  useEffect(() => cancel, [cancel]);
  return { run, cancel };
}
