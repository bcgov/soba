import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const h = vi.hoisted(() => ({ authenticated: false }));

vi.mock('@/lib/hooks/useKeycloak', () => ({
  useKeycloak: () => ({ authenticated: h.authenticated, login: vi.fn() }),
}));

vi.mock('@/app/[lang]/Providers', async () => {
  const { default: dict } = await import('@/dictionaries/en.json');
  return { useDictionary: () => dict };
});

import LandingPage from '@/app/ui/LandingPage';

const NOTICE = 'Forms are not available in this application right now.';

describe('LandingPage', () => {
  beforeEach(() => {
    h.authenticated = false;
  });

  it('tells a signed-in visitor that forms are unavailable, without a login button', () => {
    h.authenticated = true;
    render(<LandingPage />);

    expect(screen.getByText(NOTICE)).toBeInTheDocument();
    expect(screen.queryByTestId('mainarea-login-button')).not.toBeInTheDocument();
  });

  it('offers a signed-out visitor the login button, without the notice', () => {
    render(<LandingPage />);

    expect(screen.getByTestId('mainarea-login-button')).toBeInTheDocument();
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
  });
});
