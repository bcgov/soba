import { createRef, useImperativeHandle } from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { useTurnstile } from '@/src/features/formio-v5/turnstile/useTurnstile';
import { TurnstileChallenge } from '@/src/features/formio-v5/turnstile/TurnstileChallenge';
import en from '@/dictionaries/en.json';

vi.mock('@/app/[lang]/Providers', () => ({ useDictionary: () => en }));
const widgetRef = createRef<ReturnType<typeof useTurnstile>>();
const take = () => widgetRef.current!.takeToken();
function Widget({ siteKey }: Readonly<{ siteKey: string | null }>) {
  const gate = useTurnstile(siteKey, 'F0AB', 'en');
  useImperativeHandle(widgetRef, () => gate);
  return <TurnstileChallenge {...gate} />;
}
async function mount() {
  const api = {
    render: vi.fn<TurnstileApi['render']>().mockReturnValue('widget'),
    reset: vi.fn(),
    remove: vi.fn(),
  };
  window.turnstile = api;
  const view = render(<Widget siteKey="public-key" />);
  await waitFor(() => expect(api.render).toHaveBeenCalledOnce());
  return { api, view, options: api.render.mock.calls[0][1] };
}
afterEach(() => {
  cleanup();
  delete window.turnstile;
});
it('avoids loading a script or rendering anything for unprotected callers', async () => {
  const { container } = render(<Widget siteKey={null} />);
  expect(container).toBeEmptyDOMElement();
  expect(document.querySelector('script[src*="challenges.cloudflare.com"]')).toBeNull();
  await expect(take()).resolves.toBeUndefined();
});
it('binds the widget to the form and spends a separate token per waiter', async () => {
  const { api, options, view } = await mount();
  expect(options).toMatchObject({
    sitekey: 'public-key',
    action: 'soba_open',
    cData: 'f0ab',
    language: 'en',
    appearance: 'always',
    'response-field': false,
    'refresh-expired': 'auto',
  });
  const first = take(),
    second = take();
  act(() => options['before-interactive-callback']?.());
  expect(screen.getByRole('dialog', { name: en.submission.turnstile.title })).toBeVisible();
  expect(screen.queryByRole('heading')).toBeNull();
  act(() => options.callback?.('one'));
  await expect(first).resolves.toBe('one');
  expect(api.reset).toHaveBeenCalledWith('widget');
  act(() => options.callback?.('two'));
  await expect(second).resolves.toBe('two');
  expect(api.reset).toHaveBeenCalledOnce();
  view.unmount();
  expect(api.remove).toHaveBeenCalledWith('widget');
});
it('waits for another open before replacing a spent token', async () => {
  const { api, options } = await mount();
  act(() => options.callback?.('first'));
  await expect(take()).resolves.toBe('first');
  expect(api.reset).not.toHaveBeenCalled();
  let retry!: ReturnType<typeof take>;
  act(() => {
    retry = take();
  });
  expect(api.reset).toHaveBeenCalledOnce();
  act(() => options.callback?.('second'));
  await expect(retry).resolves.toBe('second');
  expect(api.reset).toHaveBeenCalledOnce();
});
it('waits for automatic refresh when an open arrives during expiry', async () => {
  const { api, options } = await mount();
  act(() => options.callback?.('old'));
  act(() => options['expired-callback']?.());
  const pending = take();
  expect(api.reset).not.toHaveBeenCalled();
  act(() => options.callback?.('fresh'));
  await expect(pending).resolves.toBe('fresh');
  expect(api.reset).not.toHaveBeenCalled();
});
it('discards expired tokens and rejects pending opens on unmount', async () => {
  const { options, view } = await mount();
  act(() => options.callback?.('old'));
  act(() => options['expired-callback']?.());
  let pending!: ReturnType<typeof take>;
  act(() => {
    pending = take();
  });
  view.unmount();
  options.callback?.('late');
  await expect(pending).rejects.toMatchObject({ code: 'turnstile_unavailable' });
});
it('reports errors and retries with a new widget', async () => {
  const { api, options } = await mount();
  const pending = take();
  act(() => options['error-callback']?.('failed'));
  await expect(pending).rejects.toMatchObject({ code: 'turnstile_unavailable', status: 503 });
  expect(screen.getByRole('alert')).toHaveTextContent(en.submission.turnstile.error);
  await userEvent.click(screen.getByRole('button', { name: en.submission.turnstile.retry }));
  await waitFor(() => expect(api.render).toHaveBeenCalledTimes(2));
  act(() => api.render.mock.calls[1][1].callback?.('fresh'));
  await act(async () => {
    await expect(take()).resolves.toBe('fresh');
  });
});
