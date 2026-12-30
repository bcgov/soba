'use client';

import { useLayoutEffect, useRef } from 'react';
import styles from './TurnstileChallenge.module.css';
import { Button, InlineAlert } from '@bcgov/design-system-react-components';
import { useDictionary } from '@/app/[lang]/Providers';
import type { useTurnstile } from './useTurnstile';

type Props = Pick<
  ReturnType<typeof useTurnstile>,
  'required' | 'verified' | 'containerRef' | 'state' | 'retry'
>;

export function TurnstileChallenge({
  required,
  verified,
  containerRef,
  state,
  retry,
}: Readonly<Props>) {
  const dict = useDictionary();
  const dialog = useRef<HTMLDialogElement>(null);
  const show = required && (!verified || state === 'interactive' || state === 'error');
  // Closing a native dialog keeps the iframe mounted for background token refreshes.
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (show) element.showModal();
    else element.close();
  }, [show, required]);

  if (!required) return null;
  const labels = dict.submission.turnstile;
  return (
    <dialog
      ref={dialog}
      data-testid="turnstile-dialog"
      className={styles.challenge}
      aria-label={labels.title}
      onCancel={(event) => event.preventDefault()}
    >
      {state === 'error' && (
        <InlineAlert data-testid="turnstile-error" variant="warning" role="alert">
          <p>{labels.error}</p>
          <Button data-testid="turnstile-retry" variant="secondary" onPress={retry}>
            {labels.retry}
          </Button>
        </InlineAlert>
      )}
      <div ref={containerRef} data-testid="turnstile-widget" />
    </dialog>
  );
}
