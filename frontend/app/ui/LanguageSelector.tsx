'use client';

import { Dropdown } from 'react-bootstrap';
import headerStyles from './Header.module.css';
import styles from './LanguageSelector.module.css';

export type LanguageOption = { value: string; label: string };

export function LanguageSelector({
  locale,
  label,
  options,
  onChange,
}: Readonly<{
  locale: string;
  label: string;
  options: LanguageOption[];
  onChange: (locale: string) => void;
}>) {
  const selectedLabel = options.find((option) => option.value === locale)?.label ?? locale;

  return (
    <Dropdown align="end">
      <Dropdown.Toggle
        id="lang-selector"
        data-testid="lang-selector"
        aria-label={`${label}: ${selectedLabel}`}
        className={`${headerStyles.dropdownToggle} ${styles.languageSelectorToggle}`}
        variant="outline-secondary"
        size="sm"
      >
        {selectedLabel}
      </Dropdown.Toggle>
      <Dropdown.Menu className={styles.menu}>
        {options.map((option) => {
          const isCurrent = option.value === locale;
          return (
            // `active` sets aria-selected, which ARIA does not allow on a button.
            <Dropdown.Item
              as="button"
              type="button"
              className={isCurrent ? 'active' : undefined}
              key={option.value}
              data-testid={`lang-option-${option.value}`}
              aria-current={isCurrent ? 'true' : undefined}
              onClick={() => {
                if (!isCurrent) onChange(option.value);
              }}
            >
              {option.label}
            </Dropdown.Item>
          );
        })}
      </Dropdown.Menu>
    </Dropdown>
  );
}
