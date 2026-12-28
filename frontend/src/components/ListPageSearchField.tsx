'use client';

import { TextField } from '@bcgov/design-system-react-components';
import { FaMagnifyingGlass } from 'react-icons/fa6';
import { useDictionary } from '@/app/[lang]/Providers';
import { ListPageFilterField } from './ListPageLayout';

type ListPageSearchFieldProps = {
  value: string;
  onChange: (value: string) => void;
  /** Searches at once on Enter; otherwise the list searches when typing pauses. */
  onSubmit?: () => void;
  testIdPrefix: string;
  'aria-describedby'?: string;
};

export function ListPageSearchField({
  value,
  onChange,
  onSubmit,
  testIdPrefix,
  'aria-describedby': describedBy,
}: Readonly<ListPageSearchFieldProps>) {
  const dict = useDictionary();

  return (
    <ListPageFilterField>
      <TextField
        aria-label={dict.general.search}
        label={dict.general.search}
        aria-describedby={describedBy}
        data-testid={`search-${testIdPrefix}-text`}
        value={value}
        onChange={onChange}
        onKeyDown={(event) => {
          if (event.key === 'Enter') onSubmit?.();
        }}
        iconRight={<FaMagnifyingGlass />}
      />
    </ListPageFilterField>
  );
}
