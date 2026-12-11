import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import en from '@/dictionaries/en.json';
import type { Dictionary } from '@/src/types/dictionary';
import CstarInfoPopover from '@/src/features/workspaces/ui/CstarInfoPopover';

const dict: Dictionary = en;
const t = dict.workspaces.access;

describe('CstarInfoPopover', () => {
  it('explains how CSTAR works when the info button is pressed', async () => {
    const user = userEvent.setup();
    render(<CstarInfoPopover dict={dict} />);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: t.cstarInfoLabel }));

    const dialog = await screen.findByRole('dialog', { name: t.cstarInfoTitle });
    expect(dialog).toHaveTextContent(t.cstarInfoIntro);
    expect(dialog).toHaveTextContent(t.cstarInfoGroups);
  });

  it('closes on Escape', async () => {
    const user = userEvent.setup();
    render(<CstarInfoPopover dict={dict} />);

    await user.click(screen.getByRole('button', { name: t.cstarInfoLabel }));
    await screen.findByRole('dialog');
    await user.keyboard('{Escape}');

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
