const queries: { sql: string; params: unknown[] }[] = [];
jest.mock('../../../../src/core/db/client', () => {
  const { drizzle } = jest.requireActual('drizzle-orm/pg-proxy');
  return {
    db: drizzle(async (sql: string, params: unknown[]) => {
      queries.push({ sql, params });
      return { rows: [] };
    }),
  };
});

import { findActiveApiCredential } from '../../../../src/core/db/repos/workspaceCredentialRepo';

describe('findActiveApiCredential', () => {
  it('looks up one active key and leaves out a deleted key and a key of a deleted form', async () => {
    await findActiveApiCredential('aps', 'client-1');
    expect(queries).toHaveLength(1);
    const [{ sql, params }] = queries;
    expect(params).toEqual(expect.arrayContaining(['aps', 'client-1', 'active']));
    expect(sql).toContain('"soba"."workspace_credential"."deleted_at" is null');
    // A workspace key has no form, so the outer join keeps it.
    expect(sql).toContain(
      'left join "soba"."form" on "soba"."form"."id" = "soba"."workspace_credential"."form_id"',
    );
    expect(sql).toContain('"soba"."form"."deleted_at" is null');
  });
});
