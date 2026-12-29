import { getTableName, type Table } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { Tx } from '../../../../src/core/db/client';

/** Each select the repo makes takes the next rows; `log` keeps the tables written, in order. */
let selects: unknown[][];
let log: string[];
let deletedWhere: { sql: string; params: unknown[] } | undefined;

const chain = (rows: unknown[]) => {
  const end = Promise.resolve(rows) as Promise<unknown[]> & Record<string, () => unknown>;
  for (const name of ['from', 'where', 'orderBy', 'limit', 'for', 'set', 'values', 'returning']) {
    end[name] = () => end;
  }
  return end;
};
const writes = (verb: string, rows: unknown[]) => (table: Table) => {
  log.push(`${verb} ${getTableName(table)}`);
  return chain(rows);
};
const tx = {
  select: () => chain(selects.shift() ?? []),
  insert: writes('insert', []),
  update: writes('update', [{ id: 's1' }]),
  delete: (table: Table) => {
    log.push(`delete ${getTableName(table)}`);
    return {
      where: async (condition: never) => {
        deletedWhere = new PgDialect().sqlToQuery(condition);
      },
    };
  },
} as unknown as Tx;

jest.mock('../../../../src/core/db/client', () => ({
  db: { transaction: (run: (tx: unknown) => unknown) => run(mockTx()) },
}));
const mockTx = () => tx;

import {
  appendStaffEdit,
  appendSubmissionRevision,
} from '../../../../src/core/db/repos/submissionRepo';

const SETTLED = 'delete engine_write_intent';
const input = {
  workspaceId: 'ws1',
  submissionId: 's1',
  revisionId: 'r1',
  actorId: 'a1',
  actorDisplayLabel: 'Filler',
  afterEngineSubmissionRef: 'eng-1',
};
const submission = (workflowState: string, headRevisionId = 'r0') => ({
  id: 's1',
  workflowState,
  headRevisionId,
});

const save = () =>
  appendSubmissionRevision({
    ...input,
    parentRevisionId: 'r0',
    eventType: 'saved',
    status: 'current',
    reason: 'accepted',
    workflowState: 'draft',
  });
const staffEdit = () => appendStaffEdit({ ...input, baseRevisionId: 'r0' });

beforeEach(() => {
  selects = [];
  log = [];
  deletedWhere = undefined;
});

it.each([
  ['a current write', save, submission('draft'), 'appended'],
  ['a write whose head moved', save, submission('draft', 'r9'), 'pending'],
  ['a staff edit', staffEdit, submission('submitted'), 'edited'],
])('%s settles its intent after inserting its revision', async (_label, write, row, outcome) => {
  selects = [[row], [], [{ latest: 1 }]];

  await expect(write()).resolves.toMatchObject({ outcome });

  expect(log.indexOf('insert submission_revision')).toBeGreaterThanOrEqual(0);
  expect(log.indexOf(SETTLED)).toBeGreaterThan(log.indexOf('insert submission_revision'));
  expect(deletedWhere?.sql).toContain('"write_count" = ');
  expect(deletedWhere?.params).toEqual(['submission', 'r1', 1]);
});

it.each([
  ['a write to a missing submission', save, [[]], 'not_found'],
  [
    'a write already recorded',
    save,
    [[submission('draft')], [{ revisionNo: 1, status: 'current', reason: 'accepted' }]],
    'replayed',
  ],
  ['a staff edit of changed answers', staffEdit, [[submission('submitted', 'r9')], []], 'stale'],
  ['a staff edit of a draft', staffEdit, [[submission('draft')], []], 'closed'],
])('%s leaves its intent', async (_label, write, rows, outcome) => {
  selects = rows;

  await expect(write()).resolves.toMatchObject({ outcome });

  expect(log).not.toContain(SETTLED);
});
