import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LanguageSelector } from '@/app/ui/LanguageSelector';

const LABEL = 'Select Language';
const options = [
  { value: 'en', label: 'EN' },
  { value: 'fr', label: 'FR' },
];

describe('LanguageSelector', () => {
  it('renders the provided options and reflects the current locale', async () => {
    render(<LanguageSelector locale="fr" label={LABEL} options={options} onChange={() => {}} />);
    const toggle = screen.getByRole('button', { name: `${LABEL}: FR` });
    expect(toggle).toHaveTextContent('FR');
    await userEvent.click(toggle);
    const en = screen.getByRole('button', { name: 'EN' });
    const fr = screen.getByRole('button', { name: 'FR' });
    expect(fr).toHaveAttribute('aria-current', 'true');
    expect(en).not.toHaveAttribute('aria-current');
    expect(fr).toHaveClass('active');
    expect(en).not.toHaveClass('active');
    // ARIA does not allow aria-selected on a button.
    expect(en).not.toHaveAttribute('aria-selected');
    expect(fr).not.toHaveAttribute('aria-selected');
  });

  it('calls onChange with the selected value', async () => {
    const onChange = vi.fn();
    render(<LanguageSelector locale="en" label={LABEL} options={options} onChange={onChange} />);
    await userEvent.click(screen.getByTestId('lang-selector'));
    await userEvent.click(screen.getByTestId('lang-option-fr'));
    expect(onChange).toHaveBeenCalledExactlyOnceWith('fr');
  });

  it('closes without calling onChange when the current locale is selected', async () => {
    const onChange = vi.fn();
    render(<LanguageSelector locale="en" label={LABEL} options={options} onChange={onChange} />);
    const toggle = screen.getByTestId('lang-selector');
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(screen.getByTestId('lang-option-en'));
    expect(onChange).not.toHaveBeenCalled();
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });
});
