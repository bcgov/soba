import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import en from '@/dictionaries/en.json';
import fr from '@/dictionaries/fr.json';
import type { Dictionary } from '@/src/types/dictionary';
import { WorkspaceRoleBadge } from '@/src/features/workspaces/ui/WorkspaceRoleBadge';

const dictEn: Dictionary = en;
const dictFr = fr as Dictionary;

describe('WorkspaceRoleBadge', () => {
  it.each([
    ['owner', 'Owner', 'Propriétaire'],
    ['admin', 'Admin', 'Administrateur'],
    ['member', 'Member', 'Membre'],
    ['viewer', 'Viewer', 'Lecteur'],
  ])('names the %s role in each language', (role, english, french) => {
    const { unmount } = render(
      <WorkspaceRoleBadge dict={dictEn} role={role} data-testid="role-badge" />,
    );
    expect(screen.getByTestId('role-badge')).toHaveTextContent(english);
    unmount();
    render(<WorkspaceRoleBadge dict={dictFr} role={role} data-testid="role-badge" />);
    expect(screen.getByTestId('role-badge')).toHaveTextContent(french);
  });

  it('renders unknown roles with capitalized label', () => {
    render(<WorkspaceRoleBadge dict={dictEn} role="custom" data-testid="role-badge" />);
    expect(screen.getByTestId('role-badge')).toHaveTextContent('Custom');
  });
});
