jest.mock('../../../src/core/db/client', () => ({ db: {}, quietDb: {} }));

import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { DbOrTx } from '../../../src/core/db/client';
import { findLiveSubmission, isSubmissionLive } from '../../../src/features/post-submission/repo';

const scope = { workspaceId: 'ws1', submissionId: 's1' };

/** An executor that answers the query with `rows` and keeps the filter it was sent. */
const executorFor = (rows: unknown[]) => {
  const where = jest.fn<object, [SQL]>(() => ({ limit: () => Promise.resolve(rows) }));
  const joined = { innerJoin: () => joined, where };
  return { executor: { select: () => ({ from: () => joined }) } as unknown as DbOrTx, where };
};

describe('findLiveSubmission', () => {
  // The form's status is not read: deleted_at alone says whether a form is live.
  it('asks for a submission and form that are not deleted, in an active workspace', async () => {
    const { executor, where } = executorFor([{ id: 's1' }]);
    await expect(findLiveSubmission(executor, scope)).resolves.toEqual({ id: 's1' });
    expect(new PgDialect().sqlToQuery(where.mock.calls[0][0])).toMatchObject({
      sql: '("soba"."submission"."id" = $1 and "soba"."submission"."workspace_id" = $2 and "soba"."submission"."deleted_at" is null and "soba"."form"."deleted_at" is null and "soba"."workspace"."status" = $3)',
      params: ['s1', 'ws1', 'active'],
    });
  });
});

describe('isSubmissionLive', () => {
  it.each([
    [true, [{ id: 's1' }]],
    [false, []],
  ])('answers %s from whether the submission is found', async (live, rows) => {
    await expect(isSubmissionLive(executorFor(rows).executor, scope)).resolves.toBe(live);
  });
});
