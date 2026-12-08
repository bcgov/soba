import { describe, it, expect } from 'vitest';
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

describe('useSchemaHistory', () => {
  it('starts with nothing to undo or redo', () => {
    const { result } = setup();
    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(false);
  });

  it('undoes and redoes recorded steps in order', () => {
    const { result } = setup();
    act(() => result.current.record(form('a')));
    act(() => result.current.record(form('b')));

    let schema: FormType | null = null;
    act(() => {
      schema = result.current.undo();
    });
    expect(schema).toEqual(form('a'));
    act(() => {
      schema = result.current.undo();
    });
    expect(schema).toEqual(form('base'));
    expect(result.current.canUndo).toBe(false);

    act(() => {
      schema = result.current.redo();
    });
    expect(schema).toEqual(form('a'));
    expect(result.current.canUndo).toBe(true);
    expect(result.current.canRedo).toBe(true);
  });

  it('returns null past either end', () => {
    const { result } = setup();
    let schema: FormType | null = form('x');
    act(() => {
      schema = result.current.undo();
    });
    expect(schema).toBeNull();
    act(() => {
      schema = result.current.redo();
    });
    expect(schema).toBeNull();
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

  it('drops the redo steps when a new step is recorded', () => {
    const { result } = setup();
    act(() => result.current.record(form('a')));
    act(() => {
      result.current.undo();
    });
    act(() => result.current.record(form('b')));
    expect(result.current.canRedo).toBe(false);

    let schema: FormType | null = null;
    act(() => {
      schema = result.current.undo();
    });
    expect(schema).toEqual(form('base'));
  });

  it(`keeps at most ${MAX_HISTORY} undo steps`, () => {
    const { result } = setup();
    for (let i = 0; i < MAX_HISTORY + 5; i++) {
      act(() => result.current.record(form(`k${i}`)));
    }
    let undone = 0;
    act(() => {
      while (result.current.undo()) undone++;
    });
    expect(undone).toBe(MAX_HISTORY);
  });
});
