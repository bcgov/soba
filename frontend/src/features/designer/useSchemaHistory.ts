import { useCallback, useRef, useState } from 'react';
import type { FormType } from '@formio/react';

/** How many designer steps can be undone. */
export const MAX_HISTORY = 30;

// Form.io gives components a new random `id` each time it rebuilds the builder, so ids are not a change.
// Only a component's own `id` (beside its `key`) is skipped; other `id` fields still count.
const withoutIds = (schema: FormType | undefined) =>
  JSON.stringify(schema, function (this: Record<string, unknown>, key, value: unknown) {
    return key === 'id' && 'key' in this ? undefined : value;
  });

/**
 * Undo/redo history of designer schema snapshots. `reset` sets the base, `record` adds a
 * step (ignoring events that left the schema unchanged), `undo`/`redo` return the schema to load.
 */
export function useSchemaHistory() {
  const history = useRef<{ entries: FormType[]; index: number }>({ entries: [], index: -1 });
  const [status, setStatus] = useState({ canUndo: false, canRedo: false });

  const commit = useCallback((entries: FormType[], index: number) => {
    history.current = { entries, index };
    setStatus({ canUndo: index > 0, canRedo: index < entries.length - 1 });
  }, []);

  const reset = useCallback((schema: FormType) => commit([schema], 0), [commit]);

  const record = useCallback(
    (schema: FormType) => {
      const { entries, index } = history.current;
      if (withoutIds(schema) === withoutIds(entries[index])) return;
      // A new step drops anything that could have been redone; the oldest step falls off past the cap.
      const next = [...entries.slice(0, index + 1), schema].slice(-MAX_HISTORY - 1);
      commit(next, next.length - 1);
    },
    [commit],
  );

  const step = useCallback(
    (delta: number): FormType | null => {
      const { entries, index } = history.current;
      const schema = entries[index + delta];
      if (!schema) return null;
      commit(entries, index + delta);
      return schema;
    },
    [commit],
  );

  return {
    reset,
    record,
    undo: useCallback(() => step(-1), [step]),
    redo: useCallback(() => step(1), [step]),
    ...status,
  };
}
