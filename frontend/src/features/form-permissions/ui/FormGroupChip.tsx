'use client';

import type { Dictionary } from '@/src/types/dictionary';
import type { FormGroupSource } from '@/src/types/formPermissions';
import styles from './FormGroupChip.module.css';

/** Shown before the name, so the source does not rest on colour alone. */
const MARKS: Record<FormGroupSource, string | null> = {
  workspace: null,
  added: '+',
  removed: '−',
};

interface FormGroupChipProps {
  dict: Dictionary;
  name: string;
  source: FormGroupSource;
  'data-testid'?: string;
}

/** A group on a form, coloured by where the person's place in it comes from. */
export function FormGroupChip({
  dict,
  name,
  source,
  'data-testid': testId,
}: Readonly<FormGroupChipProps>) {
  const mark = MARKS[source];
  return (
    <span className={`${styles.chip} ${styles[source]}`} data-testid={testId} data-source={source}>
      {mark && (
        <span className={styles.mark} aria-hidden="true">
          {mark}
        </span>
      )}
      <span className={styles.name}>{name}</span>
      <span className="visually-hidden">({dict.formPermissions.sources[source]})</span>
    </span>
  );
}

/** Chips in a row that wraps. */
export function FormGroupChips({ children }: Readonly<{ children: React.ReactNode }>) {
  return <span className={styles.chips}>{children}</span>;
}
