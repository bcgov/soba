import { describe, expect, it } from 'vitest';
import type { FormType } from '@formio/react';
import { withFilesUploadOnly } from '@/src/features/formio-v5/filesUploadOnly';

const SCHEMA = {
  display: 'form',
  components: [
    { type: 'textfield', key: 'name' },
    { type: 'file', key: 'plain', image: true },
    {
      type: 'columns',
      columns: [{ components: [{ type: 'bcgov-file', key: 'inColumn', image: true }] }],
    },
    {
      type: 'table',
      rows: [
        [
          {
            components: [
              { type: 'panel', components: [{ type: 'file', key: 'inTable', uploadOnly: false }] },
            ],
          },
        ],
      ],
    },
  ],
} as unknown as FormType;

const find = (schema: FormType, key: string): Record<string, unknown> => {
  const search = (node: unknown): Record<string, unknown> | null => {
    if (!node || typeof node !== 'object') return null;
    if ((node as { key?: unknown }).key === key) return node as Record<string, unknown>;
    for (const value of Object.values(node)) {
      const found = search(value);
      if (found) return found;
    }
    return null;
  };
  const found = search(schema);
  if (!found) throw new Error(`No component ${key}`);
  return found;
};

describe('withFilesUploadOnly', () => {
  it.each(['plain', 'inColumn', 'inTable'])(
    'sets uploadOnly and disables image mode on file component %s',
    (key) => {
      const component = find(withFilesUploadOnly(SCHEMA), key);
      expect(component.uploadOnly).toBe(true);
      expect(component.image).toBe(false);
    },
  );

  it('leaves other components as they are', () => {
    const field = find(withFilesUploadOnly(SCHEMA), 'name');
    expect(field.uploadOnly).toBeUndefined();
    expect(field.image).toBeUndefined();
  });

  it('leaves the schema it was given alone', () => {
    withFilesUploadOnly(SCHEMA);
    const plain = find(SCHEMA, 'plain');
    expect(plain.uploadOnly).toBeUndefined();
    expect(plain.image).toBe(true);
  });
});
