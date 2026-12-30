'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiErrorCodes } from '@soba/lib';
import { ApiError } from '@/src/shared/api/sobaHelpers';
import { loadTurnstile } from './loadTurnstile';

type State = 'idle' | 'loading' | 'interactive' | 'ready' | 'error';
type Waiter = { resolve: (token: string) => void; reject: (error: ApiError) => void };
const unavailable = () =>
  new ApiError('Verification is not available', 503, ApiErrorCodes.turnstile_unavailable);

export function useTurnstile(siteKey: string | null, formId: string, locale: string) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<State>('loading');
  // Keep the form mounted when a token expires or is spent so answers survive refreshes.
  const [verified, setVerified] = useState(false);
  const [generation, setGeneration] = useState(0);
  const consume = useRef<() => Promise<string | undefined>>(() => Promise.resolve(undefined));
  // The fill form holds the opener it mounted with. Keep that callback current across retries.
  const takeToken = useCallback(() => consume.current(), []);
  const retry = useCallback(() => {
    setState('loading');
    setGeneration((n) => n + 1);
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (siteKey === null || !container) {
      consume.current = () => Promise.resolve(undefined);
      return;
    }
    let disposed = false;
    let failed = false;
    let token: string | undefined;
    let widget: { api: TurnstileApi; id: string } | undefined;
    const pending: Waiter[] = [];
    const rejectPending = () => pending.splice(0).forEach((waiter) => waiter.reject(unavailable()));
    const fail = () => {
      if (disposed || failed) return;
      failed = true;
      token = undefined;
      rejectPending();
      setState('error');
    };
    // Cloudflare refreshes expired tokens. Reset spent tokens only for another open.
    let needsReset = false;
    const deliver = () => {
      if (!widget || !pending.length) return;
      if (token) {
        pending.shift()?.resolve(token);
        token = undefined;
        needsReset = true;
      }
      if (!pending.length || !needsReset) return;
      needsReset = false;
      setState('loading');
      try {
        widget.api.reset(widget.id);
      } catch {
        fail();
      }
    };
    consume.current = () =>
      new Promise<string>((resolve, reject) => {
        if (failed || disposed) {
          reject(unavailable());
          return;
        }
        pending.push({ resolve, reject });
        deliver();
      });
    void loadTurnstile()
      .then((api) => {
        if (disposed) return;
        const id = api.render(container, {
          sitekey: siteKey,
          action: 'soba_open',
          cData: formId.toLowerCase(),
          language: locale,
          execution: 'render',
          appearance: 'always',
          'refresh-expired': 'auto',
          'response-field': false,
          size: 'flexible',
          callback: (value) => {
            if (disposed || failed) return;
            token = value;
            setVerified(true);
            setState('ready');
            deliver();
          },
          'before-interactive-callback': () => {
            if (!disposed && !failed) setState('interactive');
          },
          'after-interactive-callback': () => {
            if (!disposed && !failed && !token) setState('loading');
          },
          'expired-callback': () => {
            if (!disposed && !failed) {
              token = undefined;
              needsReset = false;
              setState('loading');
            }
          },
          'error-callback': fail,
          'timeout-callback': fail,
        });
        widget = { api, id };
        deliver();
      })
      .catch(fail);
    return () => {
      disposed = true;
      rejectPending();
      widget?.api.remove(widget.id);
    };
  }, [siteKey, formId, locale, generation]);

  return {
    required: siteKey !== null,
    verified,
    containerRef,
    state: siteKey === null ? 'idle' : state,
    takeToken,
    retry,
  } as const;
}
