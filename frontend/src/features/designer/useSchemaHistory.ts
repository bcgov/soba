import { useCallback, useRef, useState } from 'react';
import type { FormType } from '@formio/react';

/** How many designer steps can be undone. */
export const MAX_HISTORY = 30;

// Form.io gives components a new random `id` each time it rebuilds the builder, so ids are not a change.
// Only the `id` of an entry in a `components` array is skipped; ids in default values and other data still count.
const withoutIds = (schema: FormType | undefined) =>
  JSON.stringify(schema, (key, value: unknown) =>
    key === 'components' && Array.isArray(value)
      ? value.map((component: Record<string, unknown>) => ({ ...component, id: undefined }))
      : value,
  );

/**
 * Undo/redo history of designer schema snapshots. `reset` sets the base, `record` adds a
 * step (ignoring events that left the schema unchanged), `step` loads the schema `delta` steps away.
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
  // Moves only once `load` succeeds, so a failed load leaves the history where the builder is.
  const step = useCallback(
    async (delta: number, load: (schema: FormType) => Promise<unknown>) => {
      const { entries, index } = history.current;
      const schema = entries[index + delta];
      if (!schema) return;
      await load(schema);
      commit(entries, index + delta);
    },
    [commit],
  );
  return { reset, record, step, ...status };
}
