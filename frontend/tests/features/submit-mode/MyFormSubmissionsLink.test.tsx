import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AppSessionSnapshot } from '@/src/app/routing/appRoutePolicy';

const h = vi.hoisted(() => ({
  session: {} as unknown,
  designMode: false as boolean | null,
  submitMode: true as boolean | null,
  followed: vi.fn(),
}));

vi.mock('@/app/[lang]/Providers', async () => {
  const dict = { ...(await import('@/dictionaries/en.json')).default, locale: 'en' };
  return { useDictionary: () => dict };
});
vi.mock('next/navigation', () => ({ usePathname: () => '/en/form/f1' }));
vi.mock('@/src/app/routing/useAppSession', () => ({ useAppSession: () => h.session }));
vi.mock('@/src/shared/api/useFeatureAllowed', async () => {
  const { FEATURE_CODES } = await import('@/src/shared/featureFlags/flags');
  return {
    useFeatureAllowed: (code: string) =>
      code === FEATURE_CODES.SUBMIT_MODE ? h.submitMode : h.designMode,
  };
});

import { LeaveGuard } from '@/src/components/LeaveGuard';
import { MyFormSubmissionsLink } from '@/src/features/formio-v5/ui/MyFormSubmissionsLink';

const SIGNED_IN: AppSessionSnapshot = {
  authenticated: true,
  initializing: false,
  initStarted: true,
  sessionReady: true,
  sessionLoadedOnce: true,
  sessionFailed: false,
  authUnavailable: false,
  needsOnboarding: false,
  canCreateWorkspace: false,
  hasWorkspaces: true,
};
const link = () => screen.queryByTestId('submission-fill-my-submissions');
const show = () => render(<MyFormSubmissionsLink formId="f1" label="Mine" />);

beforeEach(() => {
  vi.clearAllMocks();
  h.session = SIGNED_IN;
  h.designMode = false;
  h.submitMode = true;
});

describe('MyFormSubmissionsLink', () => {
  it('opens My Submissions narrowed to the form', () => {
    show();
    expect(link()).toHaveAttribute('href', '/en/my-submissions?mySubmissions.formId=f1');
  });

  it('is hidden from an anonymous visitor', () => {
    h.session = { ...SIGNED_IN, authenticated: false };
    show();
    expect(link()).toBeNull();
  });

  it('is hidden where My Submissions would send the user to onboarding', () => {
    h.session = { ...SIGNED_IN, needsOnboarding: true, hasWorkspaces: false };
    h.designMode = true;
    show();
    expect(link()).toBeNull();
  });

  it('is hidden until submit mode is known', () => {
    h.submitMode = null;
    show();
    expect(link()).toBeNull();
  });

  it('shows to the same user in the forms app, which has no onboarding', () => {
    h.session = { ...SIGNED_IN, needsOnboarding: true, hasWorkspaces: false };
    show();
    expect(link()).toBeInTheDocument();
  });

  it('asks before it leaves unsaved changes', async () => {
    const user = userEvent.setup();
    render(
      <>
        <LeaveGuard active />
        <MyFormSubmissionsLink formId="f1" label="Mine" />
      </>,
    );
    link()!.addEventListener('click', h.followed);
    await user.click(link()!);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(h.followed).not.toHaveBeenCalled();
  });
});
