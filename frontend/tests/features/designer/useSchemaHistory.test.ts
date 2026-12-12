import { describe, it, expect, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { FormType } from '@formio/react';
import { MAX_HISTORY, useSchemaHistory } from '@/src/features/designer/useSchemaHistory';

const form = (key: string, id?: string) =>
  ({ components: [{ type: 'textfield', key, ...(id ? { id } : {}) }] }) as FormType;

function setup() {
  const hook = renderHook(() => useSchemaHistory());
  act(() => hook.result.current.reset(form('base')));
  return hook;
}

// Steps `delta` and returns the schema it loaded, or null when there was none.
async function step(hook: ReturnType<typeof setup>, delta: number) {
  const load = vi.fn(() => Promise.resolve());
  await act(() => hook.result.current.step(delta, load));
  return (load.mock.lastCall as [FormType] | undefined)?.[0] ?? null;
}

describe('useSchemaHistory', () => {
  it('starts with nothing to undo or redo', () => {
    const { result } = setup();
    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(false);
  });

  it('undoes and redoes recorded steps in order', async () => {
    const hook = setup();
    act(() => hook.result.current.record(form('a')));
    act(() => hook.result.current.record(form('b')));

    expect(await step(hook, -1)).toEqual(form('a'));
    expect(await step(hook, -1)).toEqual(form('base'));
    expect(hook.result.current.canUndo).toBe(false);

    expect(await step(hook, 1)).toEqual(form('a'));
    expect(hook.result.current.canUndo).toBe(true);
    expect(hook.result.current.canRedo).toBe(true);
  });

  it('loads nothing past either end', async () => {
    const hook = setup();
    expect(await step(hook, -1)).toBeNull();
    expect(await step(hook, 1)).toBeNull();
  });

  it('stays put when the load fails', async () => {
    const hook = setup();
    act(() => hook.result.current.record(form('a')));
    await act(() =>
      expect(
        hook.result.current.step(-1, () => Promise.reject(new Error('boom'))),
      ).rejects.toThrow(),
    );
    expect(hook.result.current).toMatchObject({ canUndo: true, canRedo: false });
    expect(await step(hook, -1)).toEqual(form('base'));
  });

  // Opening and cancelling a component dialog fires change events with the same schema.
  it('ignores an event that left the schema unchanged', () => {
    const { result } = setup();
    act(() => result.current.record(form('base')));
    expect(result.current.canUndo).toBe(false);
  });

  // Form.io re-assigns random component ids whenever it rebuilds the builder, e.g. after an undo.
  it('ignores a change of component ids alone', () => {
    const { result } = setup();
    act(() => result.current.record(form('base', 'e3hlt5')));
    expect(result.current.canUndo).toBe(false);
  });

  it('records a change to an id that is not a component id', () => {
    const { result } = setup();
    const withAttribute = form('base');
    (withAttribute.components[0] as unknown as { attributes: object }).attributes = { id: 'x' };
    act(() => result.current.record(withAttribute));
    expect(result.current.canUndo).toBe(true);
  });

  // A data grid default row can hold `key` and `id` fields without being a component.
  it('records a change to an id in a default value', () => {
    const { result } = setup();
    const grid = (id: string) =>
      ({
        components: [{ type: 'datagrid', key: 'grid', defaultValue: [{ key: 'item', id }] }],
      }) as unknown as FormType;
    act(() => result.current.reset(grid('old')));
    act(() => result.current.record(grid('new')));
    expect(result.current.canUndo).toBe(true);
  });

  it('drops the redo steps when a new step is recorded', async () => {
    const hook = setup();
    act(() => hook.result.current.record(form('a')));
    await step(hook, -1);
    act(() => hook.result.current.record(form('b')));
    expect(hook.result.current.canRedo).toBe(false);

    expect(await step(hook, -1)).toEqual(form('base'));
  });

  it(`keeps at most ${MAX_HISTORY} undo steps`, async () => {
    const hook = setup();
    for (let i = 0; i < MAX_HISTORY + 5; i++) {
      act(() => hook.result.current.record(form(`k${i}`)));
    }
    let undone = 0;
    while (await step(hook, -1)) undone++;
    expect(undone).toBe(MAX_HISTORY);
  });
});
