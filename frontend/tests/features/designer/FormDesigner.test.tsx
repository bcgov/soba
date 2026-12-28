import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import type { useKeycloak as useKeycloakHook } from '@/lib/hooks/useKeycloak';

// Use a mutable keycloakState so tests can set it per-case.
let keycloakState: Partial<ReturnType<typeof useKeycloakHook>> = {
  authenticated: false,
  initializing: true,
};
vi.mock('@/lib/hooks/useKeycloak', () => ({
  useKeycloak: () => keycloakState,
}));

// The props the designer hands the Form.io builder.
type BuilderProps = {
  initialForm?: unknown;
  options?: Record<string, unknown>;
  onChange?: (schema: unknown) => void;
  onBuilderReady?: (builder: unknown) => void;
};
const builder = vi.hoisted(() => ({
  props: null as BuilderProps | null,
}));
vi.mock('@formio/react', () => ({
  FormBuilder: (props: BuilderProps) => {
    builder.props = props;
    return <div data-testid="formio-builder" />;
  },
}));
vi.mock('@/src/features/formio-v5/registerBcgovFormio', () => ({
  ensureBcgovFormioRegistered: () => Promise.resolve({ filesEnabled: false }),
}));
vi.mock('@/lib/hooks/useFormioV5FormChrome', () => ({
  useFormioV5FormChrome: () => undefined,
}));

vi.mock('@/app/[lang]/Providers', () => ({
  useDictionary: () => ({
    locale: 'en',
    form: { undoError: 'Could not undo.' },
    general: { loading: 'Loading…', loginRequired: 'Login Required' },
  }),
}));

import makeStore from '@/lib/store';
import FormDesigner, { type DesignerHistory } from '@/src/features/designer/ui/FormDesigner';

let store: ReturnType<typeof makeStore>;

type OnHistoryChange = (history: DesignerHistory | null) => void;

const designer = (onUpdateModel: () => void, onHistoryChange?: OnHistoryChange) => (
  <Provider store={store}>
    <FormDesigner
      onUpdateModel={onUpdateModel}
      onHistoryChange={onHistoryChange}
      initialModel={null}
    />
  </Provider>
);

const renderDesigner = (onUpdateModel = () => {}, onHistoryChange?: OnHistoryChange) =>
  render(designer(onUpdateModel, onHistoryChange));

describe('FormDesigner', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    store = makeStore();
  });

  it('shows the loading indicator when initializing', () => {
    keycloakState = { authenticated: false, initializing: true };
    renderDesigner();
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
  });

  it('shows login required when not authenticated', () => {
    keycloakState = { authenticated: false, initializing: false };
    renderDesigner();
    expect(screen.getByText('Login Required')).toBeInTheDocument();
  });

  // The builder's own default Submit would be drawn but never saved.
  it('starts an empty model from a Submit button and turns off the builder default', async () => {
    keycloakState = { authenticated: true, initializing: false, token: 'token' };
    renderDesigner();

    await screen.findByTestId('formio-builder');
    expect(builder.props?.options).toMatchObject({ noDefaultSubmitButton: true });
    expect(builder.props?.initialForm).toEqual({
      components: [expect.objectContaining({ type: 'button', key: 'submit', action: 'submit' })],
    });
  });

  // The builder never drops a handler it was given, and calls the oldest first.
  it('reports a change to the current callback through the first handler it gave the builder', async () => {
    keycloakState = { authenticated: true, initializing: false, token: 'token' };
    const [first, current] = [vi.fn(), vi.fn()];
    const { rerender } = renderDesigner(first);
    await screen.findByTestId('formio-builder');
    const firstHandler = builder.props?.onChange;

    rerender(designer(current));
    const schema = { components: [] };
    act(() => firstHandler?.(schema));

    expect(current).toHaveBeenCalledWith(schema);
    expect(first).not.toHaveBeenCalled();
  });

  describe('undo and redo', () => {
    const base = { components: [{ type: 'button', key: 'submit' }] };
    const changed = { components: [{ type: 'textfield', key: 'name' }, ...base.components] };
    let element: HTMLDivElement;

    // Renders the designer and hands it a fake builder whose live form starts at `base`.
    async function readyDesigner() {
      keycloakState = { authenticated: true, initializing: false, token: 'token' };
      const onUpdateModel = vi.fn();
      const onHistoryChange = vi.fn<OnHistoryChange>();
      const { unmount, rerender } = renderDesigner(onUpdateModel, onHistoryChange);
      await screen.findByTestId('formio-builder');

      element = document.createElement('div');
      element.innerHTML = '<div class="builder-sidebar"></div>';
      document.body.appendChild(element);
      const instance = {
        form: base as unknown,
        dialog: null as unknown,
        setForm: vi.fn((form: unknown) => {
          instance.form = form;
          return Promise.resolve(form);
        }),
      };
      act(() => builder.props?.onBuilderReady?.({ element, instance }));

      // The controls the designer last handed its parent.
      const history = () => onHistoryChange.mock.lastCall?.[0] as DesignerHistory;
      // A save finishing gives the designer a new callback.
      const replaceCallback = (next: () => void) => rerender(designer(next, onHistoryChange));
      return { instance, onUpdateModel, history, unmount, replaceCallback };
    }

    // Makes the next setForm wait until the returned function is called.
    function holdNextLoad(instance: Awaited<ReturnType<typeof readyDesigner>>['instance']) {
      let release = () => {};
      instance.setForm.mockImplementationOnce(
        (form: unknown) =>
          new Promise((resolve) => {
            release = () => resolve(form);
          }),
      );
      return () => release();
    }

    afterEach(() => element?.remove());

    it('starts with nothing to undo or redo', async () => {
      const { history } = await readyDesigner();
      expect(history()).toMatchObject({ canUndo: false, canRedo: false });
    });

    // Switching versions remounts the designer; the toolbar must not keep the old controls.
    it('clears the controls when it unmounts', async () => {
      keycloakState = { authenticated: true, initializing: false, token: 'token' };
      const onHistoryChange = vi.fn();
      const { unmount } = renderDesigner(() => {}, onHistoryChange);
      await screen.findByTestId('formio-builder');

      unmount();
      expect(onHistoryChange).toHaveBeenLastCalledWith(null);
    });

    it('undoes and redoes a designer change', async () => {
      const { instance, onUpdateModel, history } = await readyDesigner();

      act(() => builder.props?.onChange?.(changed));
      expect(history().canUndo).toBe(true);

      act(() => history().undo());
      await waitFor(() => expect(instance.setForm).toHaveBeenCalledWith(base));
      expect(onUpdateModel).toHaveBeenLastCalledWith(base);
      expect(history()).toMatchObject({ canUndo: false, canRedo: true });

      act(() => history().redo());
      await waitFor(() => expect(onUpdateModel).toHaveBeenLastCalledWith(changed));
      expect(instance.setForm).toHaveBeenLastCalledWith(changed);
      await waitFor(() => expect(history().canRedo).toBe(false));
    });

    // Opening and cancelling a component dialog fires change events with an unchanged form.
    it('keeps redo after an event that changed nothing', async () => {
      const { instance, history } = await readyDesigner();
      act(() => builder.props?.onChange?.(changed));
      act(() => history().undo());
      await waitFor(() => expect(instance.setForm).toHaveBeenCalledWith(base));

      act(() => builder.props?.onChange?.(structuredClone(base)));
      expect(history().canRedo).toBe(true);
    });

    // Form.io adds a dropped component before its edit dialog is saved, and takes it out on cancel.
    it('records no step for a component dropped and then cancelled', async () => {
      const { instance, history } = await readyDesigner();
      instance.dialog = {};
      act(() => builder.props?.onChange?.(changed));
      expect(history().canUndo).toBe(false);

      instance.dialog = null;
      act(() => builder.props?.onChange?.(structuredClone(base)));
      expect(history().canUndo).toBe(false);
    });

    it('records a dropped component once its edit dialog is saved', async () => {
      const { instance, history } = await readyDesigner();
      instance.dialog = {};
      act(() => builder.props?.onChange?.(changed));
      instance.dialog = null;
      act(() => builder.props?.onChange?.(changed));
      expect(history().canUndo).toBe(true);

      act(() => history().undo());
      await waitFor(() => expect(instance.setForm).toHaveBeenLastCalledWith(base));
    });

    it('drops redo once a new change is made', async () => {
      const { instance, history } = await readyDesigner();
      act(() => builder.props?.onChange?.(changed));
      act(() => history().undo());
      await waitFor(() => expect(instance.setForm).toHaveBeenCalledWith(base));

      act(() => builder.props?.onChange?.({ components: [{ type: 'email', key: 'email' }] }));
      expect(history()).toMatchObject({ canUndo: true, canRedo: false });
    });

    // A slow first load must not finish after the second one and leave the wrong form showing.
    it('loads quick undo clicks in order', async () => {
      const { instance, onUpdateModel, history } = await readyDesigner();
      act(() => builder.props?.onChange?.(changed));
      act(() => builder.props?.onChange?.({ components: [{ type: 'email', key: 'email' }] }));
      instance.setForm.mockImplementationOnce(
        (form: unknown) => new Promise((resolve) => setTimeout(() => resolve(form), 50)),
      );
      onUpdateModel.mockClear();

      act(() => {
        history().undo();
        history().undo();
      });
      await waitFor(() => expect(instance.setForm).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(onUpdateModel).toHaveBeenCalledTimes(2));
      expect(onUpdateModel).toHaveBeenLastCalledWith(base);
    });

    it('shows an error and keeps its place when a step fails to load', async () => {
      const { instance, history } = await readyDesigner();
      act(() => builder.props?.onChange?.(changed));
      instance.setForm.mockRejectedValueOnce(new Error('boom'));

      act(() => history().undo());
      await waitFor(() =>
        expect(store.getState().notification.notifications.map((n) => n.text)).toEqual([
          'Could not undo.',
        ]),
      );
      await waitFor(() => expect(history().isLoading).toBe(false));
      expect(history()).toMatchObject({ canUndo: true, canRedo: false });
    });

    it('reports a load in progress until it finishes', async () => {
      const { instance, history } = await readyDesigner();
      act(() => builder.props?.onChange?.(changed));
      const release = holdNextLoad(instance);

      act(() => history().undo());
      await waitFor(() => expect(instance.setForm).toHaveBeenCalled());
      expect(history().isLoading).toBe(true);
      // An edit made now would be lost, so the builder takes no input.
      const section = screen.getByTestId('formio-builder').closest('section');
      expect(section).toHaveAttribute('inert');
      act(release);
      await waitFor(() => expect(history().isLoading).toBe(false));
      expect(section).not.toHaveAttribute('inert');
    });

    // Switching versions remounts the designer; the old version's undo must not land on the new one.
    it('leaves the model alone when a load finishes after it unmounts', async () => {
      const { instance, onUpdateModel, history, unmount } = await readyDesigner();
      act(() => builder.props?.onChange?.(changed));
      const release = holdNextLoad(instance);
      act(() => history().undo());
      await waitFor(() => expect(instance.setForm).toHaveBeenCalled());
      onUpdateModel.mockClear();

      unmount();
      await act(async () => release());
      expect(onUpdateModel).not.toHaveBeenCalled();
    });

    it('loads an import after an undo still in progress', async () => {
      const { instance, onUpdateModel, history } = await readyDesigner();
      act(() => builder.props?.onChange?.(changed));
      const release = holdNextLoad(instance);
      act(() => history().undo());
      await waitFor(() => expect(instance.setForm).toHaveBeenCalled());

      const imported = { components: [{ type: 'email', key: 'email' }] };
      const file = { text: () => Promise.resolve(JSON.stringify(imported)) } as unknown as File;
      await act(async () => {
        fireEvent.change(screen.getByTestId('designer-import-file'), { target: { files: [file] } });
      });
      expect(instance.setForm).toHaveBeenCalledTimes(1);
      await act(async () => release());

      await waitFor(() => expect(instance.setForm).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(history().isLoading).toBe(false));
      expect(onUpdateModel.mock.lastCall?.[0]).toMatchObject(imported);
    });

    it('reports an import to the callback current when it finishes loading', async () => {
      const { instance, onUpdateModel, replaceCallback } = await readyDesigner();
      const release = holdNextLoad(instance);
      const imported = { components: [{ type: 'email', key: 'email' }] };
      // jsdom's File has no text(), which the import reads.
      const file = { text: () => Promise.resolve(JSON.stringify(imported)) } as unknown as File;
      fireEvent.change(screen.getByTestId('designer-import-file'), { target: { files: [file] } });
      await waitFor(() => expect(instance.setForm).toHaveBeenCalledTimes(1));

      const current = vi.fn();
      replaceCallback(current);
      await act(async () => release());

      expect(current).toHaveBeenCalledWith(expect.objectContaining(imported));
      expect(onUpdateModel).not.toHaveBeenCalled();
    });

    it('can undo an imported file', async () => {
      const { instance, onUpdateModel, history } = await readyDesigner();
      // jsdom's File has no text(), which the import reads.
      const file = { text: () => Promise.resolve(JSON.stringify(changed)) } as unknown as File;
      fireEvent.change(screen.getByTestId('designer-import-file'), { target: { files: [file] } });
      await waitFor(() => expect(history().canUndo).toBe(true));

      act(() => history().undo());
      await waitFor(() => expect(instance.setForm).toHaveBeenLastCalledWith(base));
      expect(onUpdateModel).toHaveBeenLastCalledWith(base);
    });
  });
});
