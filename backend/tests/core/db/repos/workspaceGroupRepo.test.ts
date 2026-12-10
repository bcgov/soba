const selectMock = jest.fn();
const txSelectMock = jest.fn();
const insertMock = jest.fn();
const updateMock = jest.fn();

jest.mock('../../../../src/core/db/client', () => ({
  db: {
    select: (...args: unknown[]) => selectMock(...args),
    update: (...args: unknown[]) => updateMock(...args),
    transaction: (run: (tx: unknown) => Promise<unknown>) =>
      run({
        select: (...args: unknown[]) => txSelectMock(...args),
        insert: (...args: unknown[]) => insertMock(...args),
      }),
  },
}));

import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { ApiErrorCodes } from '@soba/lib';
import {
  createWorkspaceGroup,
  getWorkspaceGroup,
  groupNameExistsInWorkspace,
  listWorkspaceGroups,
  removeGroupMember,
  renameGroup,
} from '../../../../src/core/db/repos/workspaceGroupRepo';
import { GROUP_NAME_TAKEN } from '../../../../src/core/messages';
import { WORKSPACE_GROUP_WORKSPACE_NAME_UNIQUE } from '../../../../src/core/db/schema';

/** A unique violation as Drizzle surfaces it: the pg error sits on the wrapper's cause. */
const uniqueViolationOn = (constraint: string) =>
  Object.assign(new Error('Failed query'), {
    cause: { code: '23505', severity: 'ERROR', constraint },
  });

/** An insert or update chain whose write fails with `err`. */
const failingWrite = (err: unknown) => {
  const rejected = Promise.reject(err);
  rejected.catch(() => undefined);
  return { values: () => rejected, set: () => ({ where: () => rejected }) };
};

/** A select chain that resolves to `rows` at whichever builder method the query ends on. */
const chain = (rows: unknown[]) => {
  const end = Promise.resolve(rows) as Promise<unknown[]> & Record<string, jest.Mock>;
  for (const name of [
    'from',
    'innerJoin',
    'leftJoin',
    'where',
    'orderBy',
    'limit',
    'offset',
    'for',
  ]) {
    end[name] = jest.fn(() => end);
  }
  return end;
};

const MEMBER = { id: 'm1', membershipId: 'wm1', userId: 'u1', displayLabel: 'Ana' };

describe('workspaceGroupRepo', () => {
  beforeEach(() => {
    selectMock.mockReset();
    txSelectMock.mockReset();
  });

  it('checks a group name in any case, matching wildcards in it literally', async () => {
    const lookup = chain([]);
    selectMock.mockReturnValueOnce(lookup);

    await expect(groupNameExistsInWorkspace('ws1', '50%_Off')).resolves.toBe(false);

    const where = new PgDialect().sqlToQuery(lookup.where.mock.calls[0][0] as SQL);
    expect(where.sql).toContain('ilike');
    expect(where.params).toContain('50\\%\\_Off');
  });

  // Both saves passed the pre-check; the loser's write hits the index instead.
  it('reports a create that loses a name race at the unique index as the name taken', async () => {
    insertMock.mockReturnValueOnce(
      failingWrite(uniqueViolationOn(WORKSPACE_GROUP_WORKSPACE_NAME_UNIQUE)),
    );

    await expect(
      createWorkspaceGroup({
        workspaceId: 'ws1',
        name: 'Reviewers',
        roleCodes: [],
        displayLabel: null,
      }),
    ).rejects.toMatchObject({ message: GROUP_NAME_TAKEN, code: ApiErrorCodes.group_name_taken });
  });

  it('reports a rename that loses a name race at the unique index as the name taken', async () => {
    updateMock.mockReturnValueOnce(
      failingWrite(uniqueViolationOn(WORKSPACE_GROUP_WORKSPACE_NAME_UNIQUE)),
    );

    await expect(
      renameGroup({ groupId: 'g1', name: 'Reviewers', displayLabel: null }),
    ).rejects.toMatchObject({ message: GROUP_NAME_TAKEN, code: ApiErrorCodes.group_name_taken });
  });

  it('passes any other failed group write through unchanged', async () => {
    const other = uniqueViolationOn('workspace_group_workspace_external_uq');
    updateMock.mockReturnValueOnce(failingWrite(other));

    await expect(
      renameGroup({ groupId: 'g1', name: 'Reviewers', displayLabel: null }),
    ).rejects.toBe(other);
  });

  it('reads one page of groups and the total from the same snapshot', async () => {
    const page = chain([]);
    const totals = chain([{ total: 7 }]);
    txSelectMock.mockReturnValueOnce(page).mockReturnValueOnce(totals);

    await expect(
      listWorkspaceGroups({
        workspaceId: 'ws1',
        offset: 5,
        limit: 5,
        sort: 'name:asc',
        locale: 'en',
      }),
    ).resolves.toEqual({ items: [], total: 7 });

    expect(page.limit).toHaveBeenCalledWith(5);
    expect(page.offset).toHaveBeenCalledWith(5);
    // An empty page has no roles or members to load.
    expect(txSelectMock).toHaveBeenCalledTimes(2);
    expect(selectMock).not.toHaveBeenCalled();
  });

  it('loads the roles and members of the groups on the page', async () => {
    const group = {
      id: 'g1',
      name: 'Reviewers',
      description: null,
      status: 'active',
      systemCode: null,
    };
    txSelectMock
      .mockReturnValueOnce(chain([group]))
      .mockReturnValueOnce(chain([{ total: 1 }]))
      .mockReturnValueOnce(chain([{ groupId: 'g1', roleCode: 'submission_reviewer' }]))
      .mockReturnValueOnce(chain([{ ...MEMBER, groupId: 'g1' }]));

    const { items } = await listWorkspaceGroups({
      workspaceId: 'ws1',
      offset: 0,
      limit: 20,
      sort: 'name:asc',
      locale: 'en',
    });

    expect(items).toEqual([
      {
        id: 'g1',
        name: 'Reviewers',
        description: null,
        status: 'active',
        system: false,
        roles: ['submission_reviewer'],
        members: [{ ...MEMBER, kind: 'user' }],
      },
    ]);
  });

  it('returns null for a group that is not in the workspace', async () => {
    selectMock.mockReturnValueOnce(chain([]));
    await expect(getWorkspaceGroup('ws1', 'missing', 'en')).resolves.toBeNull();
    expect(selectMock).toHaveBeenCalledTimes(1);
  });

  it('refuses removing the workspace owner from Form administrators', async () => {
    txSelectMock
      .mockReturnValueOnce(chain([{ id: 'g-admins' }]))
      .mockReturnValueOnce(
        chain([{ membershipId: 'wm-owner', memberKind: 'user', status: 'active', role: 'owner' }]),
      );

    await expect(
      removeGroupMember({ workspaceId: 'ws1', groupId: 'g-admins', memberId: 'wgm1' }),
    ).rejects.toMatchObject({ code: ApiErrorCodes.owner_form_admin_protected });
  });
});
