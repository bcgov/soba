'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import styles from './StickyToolbar.module.css';

type StickyToolbarProps = {
  /** Shown above the actions, and kept in view with them. */
  notices?: ReactNode;
  /** The actions at the start of the row. */
  children?: ReactNode;
  /** The actions held at the end of the row. */
  end?: ReactNode;
  'data-testid'?: string;
  actionsTestId?: string;
};

/**
 * A page's actions, and the notices about them, kept under the app header as the page scrolls.
 * Publishes its height while stuck so anchor, focus and error scrolling land below it.
 */
export function StickyToolbar({
  notices,
  children,
  end,
  'data-testid': testId,
  actionsTestId,
}: Readonly<StickyToolbarProps>) {
  const toolbarRef = useRef<HTMLDivElement>(null);

  // Notices change its height, and a short window unsticks it, so measure rather than assume.
  useEffect(() => {
    const toolbar = toolbarRef.current;
    if (!toolbar) return;
    const root = document.documentElement;
    const publishHeight = () => {
      const stuck = getComputedStyle(toolbar).position === 'sticky';
      const height = stuck ? toolbar.getBoundingClientRect().height : 0;
      root.style.setProperty('--sticky-toolbar-height', `${height}px`);
    };
    publishHeight();
    const observer = new ResizeObserver(publishHeight);
    observer.observe(toolbar);
    window.addEventListener('resize', publishHeight);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', publishHeight);
      root.style.removeProperty('--sticky-toolbar-height');
    };
  }, []);

  return (
    <div ref={toolbarRef} className={styles.toolbar} data-testid={testId}>
      <div className={styles.notices} data-testid={testId ? `${testId}-notices` : undefined}>
        {notices}
      </div>
      <div className={styles.actions} data-testid={actionsTestId}>
        {children}
        {end ? <div className={styles.end}>{end}</div> : null}
      </div>
    </div>
  );
}
