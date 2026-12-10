import type { FormType } from '@formio/react';

const FILE_COMPONENT_TYPES: ReadonlySet<unknown> = new Set(['file', 'bcgov-file']);

/** Returns a copy of `schema` with `patch` merged into every file component at any depth. */
export function patchFileComponents(
  schema: FormType,
  patch: Readonly<Record<string, unknown>>,
): FormType {
  const rewrite = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(rewrite);
    if (!node || typeof node !== 'object') return node;
    const copy: Record<string, unknown> = Object.fromEntries(
      Object.entries(node).map(([key, value]) => [key, rewrite(value)]),
    );
    return FILE_COMPONENT_TYPES.has(copy.type) ? { ...copy, ...patch } : copy;
  };
  return rewrite(schema) as FormType;
}
