import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { StickyToolbar } from '@/src/components/StickyToolbar';

const published = () => document.documentElement.style.getPropertyValue('--sticky-toolbar-height');

describe('StickyToolbar', () => {
  // jsdom applies no layout or CSS module rules, so the position and height are given here.
  let position = 'sticky';
  beforeEach(() => {
    position = 'sticky';
    vi.spyOn(window, 'getComputedStyle').mockImplementation(
      () => ({ position }) as CSSStyleDeclaration,
    );
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      height: 56,
    } as DOMRect);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.documentElement.style.removeProperty('--sticky-toolbar-height');
  });

  it('renders the notices, then the actions with the end ones last', () => {
    render(
      <StickyToolbar
        data-testid="toolbar"
        actionsTestId="actions"
        notices={<p data-testid="notice">Changed elsewhere</p>}
        end={<button type="button">Print</button>}
      >
        <button type="button">Save draft</button>
      </StickyToolbar>,
    );
    // The notices sit in their own box, which the stylesheet caps so a long one scrolls in place.
    const notices = screen.getByTestId('toolbar-notices');
    expect(screen.getByTestId('toolbar').firstElementChild).toBe(notices);
    expect(notices.firstElementChild).toBe(screen.getByTestId('notice'));
    expect(screen.getByTestId('actions').textContent).toBe('Save draftPrint');
  });

  it('publishes its height while stuck, so scrolling lands below it', () => {
    render(<StickyToolbar />);
    expect(published()).toBe('56px');
  });

  it('publishes no height when a short window unsticks it', () => {
    position = 'static';
    render(<StickyToolbar />);
    expect(published()).toBe('0px');
  });

  it('measures again when the window is resized', () => {
    render(<StickyToolbar />);
    position = 'static';
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(published()).toBe('0px');
  });

  it('removes its height when it unmounts, and stops measuring', () => {
    const { unmount } = render(<StickyToolbar />);
    unmount();
    expect(published()).toBe('');
    window.dispatchEvent(new Event('resize'));
    expect(published()).toBe('');
  });
});
