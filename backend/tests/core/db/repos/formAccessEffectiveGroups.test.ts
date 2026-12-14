jest.mock('../../../../src/core/db/client', () => {
  const { drizzle } = jest.requireActual('drizzle-orm/node-postgres');
  return { db: drizzle.mock() };
});

import { effectiveGroups } from '../../../../src/core/db/repos/formAccessRepo';

type Query = { sql: string; params: unknown[] };

const branchesOf = (query: Query): [string, string] => {
  const parts = query.sql.split(' union all ');
  expect(parts).toHaveLength(2);
  return [parts[0], parts[1]];
};

const COLUMN_PARAM = /("soba"\."[^"]+"\."[^"]+") = \$(\d+)/g;

/** Parameter values bound to `column = $N` in a SQL fragment. */
const boundValues = (fragment: string, params: unknown[], column: string): unknown[] =>
  [...fragment.matchAll(COLUMN_PARAM)]
    .filter((match) => match[1] === column)
    .map((match) => params[Number(match[2]) - 1]);

describe('effectiveGroups membership rules', () => {
  it('excludes inherited workspace memberships only for active remove rows scoped to the member, form and group', () => {
    const query = effectiveGroups('user-1', {}).toSQL();
    const [inherited] = branchesOf(query);
    const notExistsStart = inherited.indexOf('not exists (');
    expect(notExistsStart).toBeGreaterThan(-1);

    const outer = inherited.slice(0, notExistsStart);
    const removal = inherited.slice(notExistsStart);

    // Outer query keeps active workspace members of active groups.
    expect(boundValues(outer, query.params, '"soba"."workspace_membership"."user_id"')).toEqual([
      'user-1',
    ]);
    expect(boundValues(outer, query.params, '"soba"."workspace_membership"."status"')).toEqual([
      'active',
    ]);
    expect(
      boundValues(outer, query.params, '"soba"."workspace_group_membership"."status"'),
    ).toEqual(['active']);
    expect(
      boundValues(outer, query.params, '"soba"."workspace_group_membership"."member_kind"'),
    ).toEqual(['user']);
    expect(boundValues(outer, query.params, '"soba"."workspace_group"."status"')).toEqual([
      'active',
    ]);

    // Removal check is correlated to the exact member, form and group, leaving other members and forms intact.
    expect(removal).toContain('"soba"."form_group_override"."form_id" = "soba"."form"."id"');
    expect(removal).toContain(
      '"soba"."form_group_override"."group_id" = "soba"."workspace_group"."id"',
    );
    expect(removal).toContain(
      '"soba"."form_group_override_member"."workspace_membership_id" = "soba"."workspace_membership"."id"',
    );

    // Only active overrides and active user-kind remove rows can exclude inherited membership.
    expect(boundValues(removal, query.params, '"soba"."form_group_override"."status"')).toEqual([
      'active',
    ]);
    expect(
      boundValues(removal, query.params, '"soba"."form_group_override_member"."status"'),
    ).toEqual(['active']);
    expect(
      boundValues(removal, query.params, '"soba"."form_group_override_member"."member_kind"'),
    ).toEqual(['user']);
    expect(
      boundValues(removal, query.params, '"soba"."form_group_override_member"."effect"'),
    ).toEqual(['remove']);
  });

  it('adds form-level members only through active add rows on active overrides, groups and memberships', () => {
    const query = effectiveGroups('user-1', {}).toSQL();
    const [, added] = branchesOf(query);

    expect(added).toContain(
      '"soba"."form_group_override_member"."workspace_membership_id" = "soba"."workspace_membership"."id"',
    );
    expect(added).toContain(
      '"soba"."form_group_override"."id" = "soba"."form_group_override_member"."override_id"',
    );
    expect(added).toContain(
      '"soba"."form_group_override"."workspace_id" = "soba"."workspace_membership"."workspace_id"',
    );
    expect(added).toContain('"soba"."form"."id" = "soba"."form_group_override"."form_id"');
    expect(added).toContain(
      '"soba"."form"."workspace_id" = "soba"."workspace_membership"."workspace_id"',
    );

    expect(boundValues(added, query.params, '"soba"."workspace_membership"."user_id"')).toEqual([
      'user-1',
    ]);
    expect(boundValues(added, query.params, '"soba"."workspace_membership"."status"')).toEqual([
      'active',
    ]);
    expect(boundValues(added, query.params, '"soba"."form_group_override"."status"')).toEqual([
      'active',
    ]);
    expect(
      boundValues(added, query.params, '"soba"."form_group_override_member"."status"'),
    ).toEqual(['active']);
    expect(
      boundValues(added, query.params, '"soba"."form_group_override_member"."member_kind"'),
    ).toEqual(['user']);
    expect(
      boundValues(added, query.params, '"soba"."form_group_override_member"."effect"'),
    ).toEqual(['add']);
    expect(boundValues(added, query.params, '"soba"."workspace_group"."status"')).toEqual([
      'active',
    ]);
  });

  it('keeps active-membership and live-form guards in both branches when resolving all members', () => {
    const query = effectiveGroups(null, {
      workspaceId: 'ws-1',
      formIds: ['form-1'],
      liveFormsOnly: true,
    }).toSQL();
    const [inherited, added] = branchesOf(query);

    for (const branch of [inherited, added]) {
      expect(boundValues(branch, query.params, '"soba"."workspace_membership"."user_id"')).toEqual(
        [],
      );
      expect(boundValues(branch, query.params, '"soba"."workspace_membership"."status"')).toEqual([
        'active',
      ]);
      expect(
        boundValues(branch, query.params, '"soba"."workspace_membership"."workspace_id"'),
      ).toEqual(['ws-1']);
      expect(branch).toContain('"soba"."form"."deleted_at" is null');
    }
  });
});
