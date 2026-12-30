const mockQueries: { sql: string; params: unknown[] }[] = [];
/** The rows each query answers with, in order; a row is its values in the order selected. */
const mockAnswers: unknown[][][] = [];
jest.mock('../../../../src/core/db/client', () => {
  const { drizzle } = jest.requireActual('drizzle-orm/pg-proxy');
  return {
    db: drizzle(async (sql: string, params: unknown[]) => {
      mockQueries.push({ sql, params });
      return { rows: mockAnswers.shift() ?? [] };
    }),
  };
});

import { db, type Tx } from '../../../../src/core/db/client';
import {
  countDueEngineWriteIntentsOfOthers,
  failEngineWriteIntent,
  findEngineWriteReferences,
  listDueEngineWriteIntents,
  lockDueEngineWriteIntent,
  recordEngineWriteIntent,
  settleEngineWriteIntent,
} from '../../../../src/core/db/repos/engineWriteIntentRepo';

const tx = db as unknown as Tx;
const engine = { engineCode: 'formio-v5', workspaceId: 'ws1' };

beforeEach(() => {
  mockQueries.length = 0;
  mockAnswers.length = 0;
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
])('records %s, in place of what an earlier write recorded', async (_label, write, values) => {
  await recordEngineWriteIntent(write);

  expect(mockQueries[0].sql).toMatch(
    /\("id", "kind", "key", "engine_code", "workspace_id", "engine_form_ref", "submission_id"/,
  );
  const { sql, params } = mockQueries[0];
  expect(params.slice(1, 7)).toEqual(values);
  const [, update] = sql.split(' do update set ');
  const replaced = [...update.matchAll(/"(\w+)" = \$(\d+)/g)].map(([, column, n]) => [
    column,
    params[Number(n) - 1],
  ]);
  const [, , engineCode, workspaceId, engineFormRef, submissionId] = values;
  expect(Object.fromEntries(replaced)).toEqual({
    engine_code: engineCode,
    workspace_id: workspaceId,
    engine_form_ref: engineFormRef,
    submission_id: submissionId,
  });
});

it.each([
  ['recorded', [['i1']], true],
  ['refused when another submission holds the intent', [], false],
])('tells whether a write was %s', async (_label, rows, recorded) => {
  mockAnswers.push(rows);

  await expect(
    recordEngineWriteIntent({
      ...engine,
      kind: 'submission',
      revisionId: 'r1',
      submissionId: 's1',
      engineFormRef: 'form-1',
    }),
  ).resolves.toBe(recorded);

  expect(mockQueries[0].sql).toMatch(
    / where "soba"\."engine_write_intent"\."submission_id" is not distinct from excluded\.submission_id returning "id"$/,
  );
});

it('settles an intent only one write has used', async () => {
  await settleEngineWriteIntent(tx, 'submission', 'r1');

  expect(mockQueries).toHaveLength(1);
  expect(mockQueries[0].sql).toMatch(/^delete from "soba"\."engine_write_intent" where /);
  expect(mockQueries[0].sql).toContain('"write_count" = $3');
  expect(mockQueries[0].params).toEqual(['submission', 'r1', 1]);
});

const DUE = `"written_at" < now() - $`;

it('lists the due intents of the installed engines, fewest attempts first and then oldest', async () => {
  await listDueEngineWriteIntents(['formio-v5'], { graceMs: 5000, batch: 7 });

  const [{ sql, params }] = mockQueries;
  expect(sql).toContain('"engine_code" in ($1)');
  expect(sql).toContain(DUE);
  expect(sql).toMatch(/order by \S+"sweep_attempts" asc, \S+"written_at" asc limit \$3$/);
  expect(params).toEqual(['formio-v5', 5000, 7]);
});

it('counts the due intents of other engines by engine', async () => {
  await countDueEngineWriteIntentsOfOthers(['formio-v5'], 5000);

  const [{ sql, params }] = mockQueries;
  expect(sql).toContain('"engine_code" not in ($1)');
  expect(sql).toContain(DUE);
  expect(params).toEqual(['formio-v5', 5000]);
});

it('locks a listed intent that is still due and that no other pod holds or has tried', async () => {
  await lockDueEngineWriteIntent(tx, { id: 'i1', sweepAttempts: 2 }, 5000);

  const [{ sql, params }] = mockQueries;
  expect(sql).toContain('"sweep_attempts" = $2');
  expect(sql).toContain(DUE);
  expect(sql).toMatch(/ for update skip locked$/);
  expect(params).toEqual(['i1', 2, 5000]);
});

it('raises the attempts of an intent the sweep could not settle', async () => {
  await failEngineWriteIntent('i1', 'FormioApiError 502');

  const [{ sql, params }] = mockQueries;
  expect(sql).toContain('"sweep_attempts" = "soba"."engine_write_intent"."sweep_attempts" + 1');
  expect(params).toEqual(['FormioApiError 502', 'i1']);
});

describe('findEngineWriteReferences', () => {
  it('reads a version and its revisions by id, deleted ones included', async () => {
    const intent = { kind: 'schema', key: 'v1', submissionId: null };
    await findEngineWriteReferences(tx, intent, ['a', 'b']);

    const [{ sql, params }] = mockQueries;
    expect(sql).toMatch(
      /^select \S+"engine_schema_ref", \S+"before_engine_schema_ref", \S+"after_engine_schema_ref" from "soba"."form_version" left join "soba"."form_version_revision" on /,
    );
    expect(sql).toContain('"before_engine_schema_ref" in ($1, $2)');
    expect(sql).toContain('"after_engine_schema_ref" in ($3, $4)');
    expect(sql).not.toContain('deleted_at');
    expect(params).toEqual(['a', 'b', 'a', 'b', 'v1']);
  });

  it('reads a revision and its submission by id, deleted ones included', async () => {
    const intent = { kind: 'submission', key: 'r1', submissionId: 's1' };
    await findEngineWriteReferences(tx, intent, ['a']);

    const [revision, submission] = mockQueries;
    expect(revision.params).toEqual(['r1']);
    expect(revision.sql).toMatch(/^select "submission_id", "after_engine_submission_ref" from /);
    expect(submission.sql).toMatch(
      /^select \S+"engine_submission_ref", \S+"before_engine_submission_ref", \S+"after_engine_submission_ref" from "soba"."submission" left join "soba"."submission_revision" on /,
    );
    expect(submission.sql).not.toContain('deleted_at');
    expect(submission.params).toEqual(['a', 'a', 's1']);
  });

  const schema = { kind: 'schema', key: 'v1', submissionId: null };
  const submission = { kind: 'submission', key: 'r1', submissionId: 's1' };
  const REFS = ['current', 'before', 'after', 'unused'];

  it('finds the refs that a version and any of its revisions hold', async () => {
    mockAnswers.push([
      ['current', 'before', null],
      ['current', null, 'after'],
    ]);

    await expect(findEngineWriteReferences(tx, schema, REFS)).resolves.toEqual({
      written: 'current',
      referenced: ['current', 'before', 'after'],
    });
  });

  it('finds the refs that a submission and any of its revisions hold', async () => {
    mockAnswers.push(
      [['s1', 'after']],
      [
        ['current', 'before', null],
        ['current', null, 'after'],
      ],
    );

    await expect(findEngineWriteReferences(tx, submission, REFS)).resolves.toEqual({
      written: 'after',
      referenced: ['current', 'before', 'after'],
    });
  });

  it('looks in the submission that has the revision as well as the one it was written for', async () => {
    mockAnswers.push([['s2', 'after']]);

    await findEngineWriteReferences(tx, submission, ['a']);

    expect(mockQueries[1].params).toEqual(['a', 'a', 's2', 's1']);
  });

  it('does not take the document of a revision another submission has for the one written', async () => {
    mockAnswers.push([['s2', 'after']], [['current', null, 'after']]);

    await expect(findEngineWriteReferences(tx, submission, REFS)).resolves.toEqual({
      written: undefined,
      referenced: ['current', 'after'],
    });
  });

  it.each([
    ['version', schema],
    ['revision', submission],
  ])('tells a missing %s from one with no document', async (_label, intent) => {
    await expect(findEngineWriteReferences(tx, intent, REFS)).resolves.toEqual({
      written: undefined,
      referenced: [],
    });

    mockAnswers.push(intent === schema ? [[null, null, null]] : [['s1', null]]);
    await expect(findEngineWriteReferences(tx, intent, REFS)).resolves.toEqual({
      written: null,
      referenced: [],
    });
  });
});
