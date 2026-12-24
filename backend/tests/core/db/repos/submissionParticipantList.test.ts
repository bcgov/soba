import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';

const wheres: SQL[] = [];

// A query that records its where clause and finds nothing.
const query = () => {
  const chain: Record<string, unknown> = {
    then: (resolve: (rows: unknown[]) => unknown) => Promise.resolve([]).then(resolve),
  };
  for (const step of ['from', 'innerJoin', 'leftJoin', 'orderBy', 'limit', 'offset', 'groupBy']) {
    chain[step] = () => chain;
  }
  chain.where = (clause: SQL) => {
    wheres.push(clause);
    return chain;
  };
  return chain;
};
const mockTx = { select: () => query(), selectDistinct: () => query() };
jest.mock('../../../../src/core/db/client', () => ({
  db: {
    select: () => mockTx.select(),
    transaction: (run: (tx: unknown) => unknown) => run(mockTx),
  },
}));
jest.mock('../../../../src/core/db/repos/submitterFormRepo', () => ({
  listSubmitterForms: () => Promise.resolve([]),
}));

import { listSubmissionsForParticipant } from '../../../../src/core/db/repos/submissionRepo';

const FORM_ID = '01a0a276-8dee-71e4-8951-5effdc491be0';
const input = {
  userId: 'user-1',
  offset: 0,
  limit: 10,
  sort: 'updatedAt:desc' as const,
  locale: 'en' as const,
};
const sqlOf = (clause: SQL) => new PgDialect().sqlToQuery(clause);

beforeEach(() => {
  wheres.length = 0;
});

it("narrows the page and its count to one form, still within the caller's own rows", async () => {
  await listSubmissionsForParticipant({ ...input, formId: FORM_ID });

  expect(wheres).toHaveLength(2);
  for (const { sql, params } of wheres.map(sqlOf)) {
    expect(sql).toMatch(/"submission_participant"\."user_id" = \$\d+/);
    expect(sql).toMatch(/"submission"\."form_id" = \$\d+/);
    expect(sql).not.toMatch(/"form_id" = \$\d+ or /);
    expect(params).toEqual(expect.arrayContaining(['user-1', FORM_ID]));
  }
});

it('reads every form without the filter', async () => {
  await listSubmissionsForParticipant(input);
  for (const { sql } of wheres.map(sqlOf)) expect(sql).not.toMatch(/"form_id" = \$/);
});
