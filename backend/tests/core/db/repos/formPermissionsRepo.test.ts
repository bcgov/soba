const txSelectMock = jest.fn();
const tx = { select: (...args: unknown[]) => txSelectMock(...args) };

jest.mock('../../../../src/core/db/client', () => {
  const subquery = () => {
    const end: Record<string, jest.Mock> = {};
    for (const name of ['from', 'innerJoin', 'where', 'as']) end[name] = jest.fn(() => end);
    return end;
  };
  return {
    db: {
      select: jest.fn(subquery),
      transaction: (run: (t: unknown) => Promise<unknown>) => run(tx),
    },
  };
});

jest.mock('../../../../src/core/db/repos/formAccessRepo', () => ({
  ...jest.requireActual('../../../../src/core/db/repos/formAccessRepo'),
  effectiveGroups: () => ({ as: () => ({ userId: 'effective_user_id' }) }),
}));
jest.mock('../../../../src/core/db/repos/formGroupOverrideRepo', () => ({
  applyOverrideChanges: jest.fn(),
}));
jest.mock('../../../../src/core/db/repos/workspaceGroupRepo', () => ({
  lockFormAdmins: jest.fn(),
}));
jest.mock('../../../../src/core/db/repos/workspaceAccessRepo', () => ({
  activateMembership: jest.fn(),
  lockActiveGroups: jest.fn(),
  lockActiveMembership: jest.fn(),
}));

import { ApiErrorCodes } from '@soba/lib';
import { ConflictError } from '../../../../src/core/errors';
import { applyOverrideChanges } from '../../../../src/core/db/repos/formGroupOverrideRepo';
import { lockFormAdmins } from '../../../../src/core/db/repos/workspaceGroupRepo';
import {
  activateMembership,
  lockActiveGroups,
  lockActiveMembership,
} from '../../../../src/core/db/repos/workspaceAccessRepo';
import {
  addFormMember,
  setFormMemberGroups,
} from '../../../../src/core/db/repos/formPermissionsRepo';

/** A select chain that resolves to `rows` at whichever builder method the query ends on. */
const chain = (rows: unknown[]) => {
  const end = Promise.resolve(rows) as Promise<unknown[]> & Record<string, jest.Mock>;
  for (const name of ['from', 'innerJoin', 'where', 'limit']) {
    end[name] = jest.fn(() => end);
  }
  return end;
};

const REF = { workspaceId: 'ws1', formId: 'f1' };
const ADMIN_ROW = [{ userId: 'u-admin' }];

/**
 * Queues the reads one write makes, in order: whether the form has a signed-in administrator, the
 * member's workspace groups, their override rows on the form, then the administrator check again.
 */
const queueReads = (args: {
  adminBefore?: boolean;
  workspaceGroupIds?: string[];
  overrides?: { groupId: string; effect: 'add' | 'remove' }[];
  adminAfter?: boolean;
}) => {
  txSelectMock
    .mockReturnValueOnce(chain(args.adminBefore === false ? [] : ADMIN_ROW))
    .mockReturnValueOnce(chain((args.workspaceGroupIds ?? []).map((groupId) => ({ groupId }))))
    .mockReturnValueOnce(chain(args.overrides ?? []))
    .mockReturnValueOnce(chain(args.adminAfter === false ? [] : ADMIN_ROW));
};

const changesWritten = () =>
  jest.mocked(applyOverrideChanges).mock.calls.flatMap(([, args]) => args.changes);

const set = (groupIds: string[]) =>
  setFormMemberGroups({ ...REF, membershipId: 'wm1', groupIds, displayLabel: 'Ana' });

const add = (groupIds: string[]) =>
  addFormMember({ ...REF, userId: 'u1', groupIds, actorId: 'actor', displayLabel: 'Ana' });

describe('formPermissionsRepo', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    txSelectMock.mockReset();
    jest.mocked(lockActiveGroups).mockImplementation(async (_tx, _ws, ids) => [...new Set(ids)]);
  });

  it('set: takes out a workspace group left unchosen and adds one the workspace does not give', async () => {
    queueReads({ workspaceGroupIds: ['g-keep', 'g-drop'] });

    await set(['g-keep', 'g-new']);

    expect(lockActiveMembership).toHaveBeenCalledWith(tx, 'ws1', 'wm1');
    expect(lockFormAdmins).toHaveBeenCalledWith(tx, 'ws1');
    expect(changesWritten()).toEqual(
      expect.arrayContaining([
        { groupId: 'g-drop', membershipId: 'wm1', effect: 'remove' },
        { groupId: 'g-new', membershipId: 'wm1', effect: 'add' },
      ]),
    );
    expect(changesWritten()).toHaveLength(2);
    expect(jest.mocked(applyOverrideChanges).mock.calls[0][1]).toMatchObject({
      workspaceId: 'ws1',
      formId: 'f1',
      displayLabel: 'Ana',
    });
  });

  it('set: clears form rows the new set no longer needs, and leaves rows that already say so', async () => {
    queueReads({
      workspaceGroupIds: ['g-restored', 'g-still-out'],
      overrides: [
        { groupId: 'g-restored', effect: 'remove' },
        { groupId: 'g-still-out', effect: 'remove' },
        { groupId: 'g-dropped-add', effect: 'add' },
      ],
    });

    await set(['g-restored']);

    expect(changesWritten()).toEqual(
      expect.arrayContaining([
        { groupId: 'g-restored', membershipId: 'wm1', effect: null },
        { groupId: 'g-dropped-add', membershipId: 'wm1', effect: null },
      ]),
    );
    expect(changesWritten()).toHaveLength(2);
  });

  it('set: writes nothing when the groups on the form are already the ones chosen', async () => {
    queueReads({ workspaceGroupIds: ['g1'], overrides: [{ groupId: 'g2', effect: 'add' }] });

    await set(['g1', 'g2']);

    expect(applyOverrideChanges).not.toHaveBeenCalled();
  });

  it('set: refuses a change that leaves the form without a signed-in administrator', async () => {
    queueReads({ workspaceGroupIds: ['g-admins'], adminAfter: false });

    const write = set([]);

    await expect(write).rejects.toBeInstanceOf(ConflictError);
    await expect(write).rejects.toMatchObject({ code: ApiErrorCodes.form_admin_required });
  });

  it('set: lets a form that already had no signed-in administrator change', async () => {
    txSelectMock
      .mockReturnValueOnce(chain([]))
      .mockReturnValueOnce(chain([{ groupId: 'g-admins' }]))
      .mockReturnValueOnce(chain([]));

    await expect(set([])).resolves.toBeUndefined();

    // The administrator check is not read again.
    expect(txSelectMock).toHaveBeenCalledTimes(3);
  });

  it('add: makes a viewer membership for someone not in the workspace, keeping one that is active', async () => {
    jest.mocked(activateMembership).mockResolvedValue('wm-new');
    queueReads({});

    await expect(add(['g1'])).resolves.toBe('wm-new');

    expect(activateMembership).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        workspaceId: 'ws1',
        userId: 'u1',
        role: 'viewer',
        existingActive: 'keep',
      }),
    );
    expect(changesWritten()).toEqual([{ groupId: 'g1', membershipId: 'wm-new', effect: 'add' }]);
  });

  it('add: keeps the groups a member already has on the form', async () => {
    jest.mocked(activateMembership).mockResolvedValue('wm1');
    queueReads({
      workspaceGroupIds: ['g-workspace', 'g-taken-out'],
      overrides: [
        { groupId: 'g-taken-out', effect: 'remove' },
        { groupId: 'g-added', effect: 'add' },
      ],
    });

    await add(['g-new']);

    // Only the new group is written; the rest stay as the form has them.
    expect(changesWritten()).toEqual([{ groupId: 'g-new', membershipId: 'wm1', effect: 'add' }]);
  });
});
