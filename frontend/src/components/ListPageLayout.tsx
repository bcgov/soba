'use client';

import type { ReactNode } from 'react';
import { Button } from '@bcgov/design-system-react-components';
import { useDictionary } from '@/app/[lang]/Providers';
import styles from './ListPageLayout.module.css';

/** A list's search, filters and Reset Filters on one wrapping row, then its actions. */
export function ListPageToolbar({ children }: Readonly<{ children: ReactNode }>) {
  return <div className={styles.toolbar}>{children}</div>;
}

/** Create or Add, held at the end of the toolbar row. */
export function ListPageActions({ children }: Readonly<{ children: ReactNode }>) {
  return <div className={styles.actions}>{children}</div>;
}

/** Sizes a filter control; the design system replaces its own root class when given one. */
export function ListPageFilterField({ children }: Readonly<{ children: ReactNode }>) {
  return <div className={styles.filterField}>{children}</div>;
}

type ResetFiltersButtonProps = {
  onPress: () => void;
  testId: string;
};

export function ResetFiltersButton({ onPress, testId }: Readonly<ResetFiltersButtonProps>) {
  const dict = useDictionary();
  return (
    <Button variant="secondary" onPress={onPress} data-testid={testId}>
      {dict.general.clearFilters}
    </Button>
  );
}

export function ListPageAuthGate({ children }: Readonly<{ children: ReactNode }>) {
  return <div className={styles.authGate}>{children}</div>;
}
