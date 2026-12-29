const mockQueries: { sql: string; params: unknown[] }[] = [];
jest.mock('../../../../src/core/db/client', () => {
  const { drizzle } = jest.requireActual('drizzle-orm/pg-proxy');
  return {
    db: drizzle(async (sql: string, params: unknown[]) => {
      mockQueries.push({ sql, params });
      return { rows: [] };
    }),
  };
});

import { db, type Tx } from '../../../../src/core/db/client';
import {
  recordEngineWriteIntent,
  settleEngineWriteIntent,
} from '../../../../src/core/db/repos/engineWriteIntentRepo';

const engine = { engineCode: 'formio-v5', workspaceId: 'ws1' };

beforeEach(() => {
  mockQueries.length = 0;
});

it('counts another write of the same document and restarts its clock, in one statement', async () => {
  await recordEngineWriteIntent({ ...engine, kind: 'schema', formVersionId: 'v1' });

  expect(mockQueries).toHaveLength(1);
  const [insert, update] = mockQueries[0].sql.split(' on conflict ');
  expect(insert).toMatch(/^insert into "soba"\."engine_write_intent" /);
  expect(update).toMatch(/^\("kind","key"\) do update set /);
  expect(update).toContain('"write_count" = "soba"."engine_write_intent"."write_count" + 1');
  expect(update).toContain('"written_at" = now()');
});

it.each([
  [
    'a schema by its form version',
    { ...engine, kind: 'schema' as const, formVersionId: 'v1' },
    ['schema', 'v1', 'formio-v5', 'ws1', null, null],
  ],
  [
    'a submission by its revision, with the engine form that holds it',
    {
      ...engine,
      kind: 'submission' as const,
      revisionId: 'r1',
      submissionId: 's1',
      engineFormRef: 'form-1',
    },
    ['submission', 'r1', 'formio-v5', 'ws1', 'form-1', 's1'],
  ],
])('records %s', async (_label, write, values) => {
  await recordEngineWriteIntent(write);

  expect(mockQueries[0].sql).toMatch(
    /\("id", "kind", "key", "engine_code", "workspace_id", "engine_form_ref", "submission_id"/,
  );
  expect(mockQueries[0].params.slice(1, 7)).toEqual(values);
});

it('settles an intent only one write has used', async () => {
  await settleEngineWriteIntent(db as unknown as Tx, 'submission', 'r1');

  expect(mockQueries).toHaveLength(1);
  expect(mockQueries[0].sql).toMatch(/^delete from "soba"\."engine_write_intent" where /);
  expect(mockQueries[0].sql).toContain('"write_count" = $3');
  expect(mockQueries[0].params).toEqual(['submission', 'r1', 1]);
});
