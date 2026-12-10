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
  effectiveGroups: () => ({
    as: () => ({ formId: 'effective_form_id', userId: 'effective_user_id' }),
  }),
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
  patchFormMemberGroups,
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
 * Queues the reads one write makes: optional before/after signed-in form admin checks and the
 * member's touched workspace groups and overrides.
 */
const queueReads = (args: {
  adminBefore?: boolean;
  workspaceGroupIds?: string[];
  overrides?: { groupId: string; effect: 'add' | 'remove' }[];
  adminAfter?: boolean;
  withAdminCheck?: boolean;
}) => {
  if (args.withAdminCheck !== false) {
    txSelectMock.mockReturnValueOnce(chain(args.adminBefore === false ? [] : ADMIN_ROW));
  }
  txSelectMock
    .mockReturnValueOnce(chain((args.workspaceGroupIds ?? []).map((groupId) => ({ groupId }))))
    .mockReturnValueOnce(chain(args.overrides ?? []));
  if (args.withAdminCheck !== false && args.adminBefore !== false) {
    txSelectMock.mockReturnValueOnce(chain(args.adminAfter === false ? [] : ADMIN_ROW));
  }
};

const changesWritten = () =>
  jest.mocked(applyOverrideChanges).mock.calls.flatMap(([, args]) => args.changes);

const patch = (changes: { add?: string[]; remove?: string[] }) =>
  patchFormMemberGroups({
    ...REF,
    membershipId: 'wm1',
    add: changes.add ?? [],
    remove: changes.remove ?? [],
    displayLabel: 'Ana',
  });

const add = (groupIds: string[]) =>
  addFormMember({ ...REF, userId: 'u1', groupIds, actorId: 'actor', displayLabel: 'Ana' });

describe('formPermissionsRepo', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    txSelectMock.mockReset();
    jest.mocked(lockActiveMembership).mockResolvedValue({ userId: 'u1', role: 'member' });
    jest.mocked(lockFormAdmins).mockResolvedValue('g-admins');
    jest.mocked(lockActiveGroups).mockImplementation(async (_tx, _ws, ids) => [...new Set(ids)]);
  });

  it('patch: removes a workspace group and adds a non-workspace group without touching unlisted groups', async () => {
    queueReads({ workspaceGroupIds: ['g-drop'] });

    await patch({ add: ['g-new'], remove: ['g-drop'] });

    expect(lockActiveMembership).toHaveBeenCalledWith(tx, 'ws1', 'wm1');
    expect(lockFormAdmins).toHaveBeenCalledWith(tx, 'ws1');
    expect(lockActiveGroups).toHaveBeenCalledWith(tx, 'ws1', ['g-new', 'g-drop']);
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

  it('patch: clears form rows the delta undoes, and leaves rows that already match', async () => {
    queueReads({
      workspaceGroupIds: ['g-restored', 'g-still-out'],
      overrides: [
        { groupId: 'g-restored', effect: 'remove' },
        { groupId: 'g-still-out', effect: 'remove' },
        { groupId: 'g-dropped-add', effect: 'add' },
      ],
    });

    await patch({ add: ['g-restored'], remove: ['g-still-out', 'g-dropped-add'] });

    expect(changesWritten()).toEqual(
      expect.arrayContaining([
        { groupId: 'g-restored', membershipId: 'wm1', effect: null },
        { groupId: 'g-dropped-add', membershipId: 'wm1', effect: null },
      ]),
    );
    expect(changesWritten()).toHaveLength(2);
  });

  it('patch: writes nothing for an empty delta', async () => {
    await patch({});

    expect(lockActiveMembership).toHaveBeenCalledWith(tx, 'ws1', 'wm1');
    expect(lockFormAdmins).not.toHaveBeenCalled();
    expect(applyOverrideChanges).not.toHaveBeenCalled();
  });

  it('patch: skips the form admin lock when only adding groups', async () => {
    queueReads({ withAdminCheck: false, workspaceGroupIds: [] });

    await patch({ add: ['g-new'] });

    expect(lockFormAdmins).not.toHaveBeenCalled();
    expect(changesWritten()).toEqual([{ groupId: 'g-new', membershipId: 'wm1', effect: 'add' }]);
  });

  it('patch: refuses a removal that leaves the form without a signed-in administrator', async () => {
    queueReads({ workspaceGroupIds: ['g-admins'], adminAfter: false });

    const write = patch({ remove: ['g-admins'] });

    await expect(write).rejects.toBeInstanceOf(ConflictError);
    await expect(write).rejects.toMatchObject({ code: ApiErrorCodes.form_admin_required });
  });

  it('patch: refuses removing the workspace owner from Form administrators, while allowing other groups', async () => {
    jest.mocked(lockActiveMembership).mockResolvedValue({ userId: 'u-owner', role: 'owner' });

    const refused = patch({ remove: ['g-admins'] });
    await expect(refused).rejects.toBeInstanceOf(ConflictError);
    await expect(refused).rejects.toMatchObject({
      code: ApiErrorCodes.owner_form_admin_protected,
    });
    expect(applyOverrideChanges).not.toHaveBeenCalled();

    queueReads({ workspaceGroupIds: ['g-submitters'] });
    await expect(patch({ remove: ['g-submitters'] })).resolves.toBeUndefined();
    expect(changesWritten()).toEqual([
      { groupId: 'g-submitters', membershipId: 'wm1', effect: 'remove' },
    ]);
  });

  it('patch: lets a form that already had no signed-in administrator change', async () => {
    queueReads({ adminBefore: false, workspaceGroupIds: ['g-admins'] });

    await expect(patch({ remove: ['g-admins'] })).resolves.toBeUndefined();

    // The administrator check is not read again.
    expect(txSelectMock).toHaveBeenCalledTimes(3);
  });

  it('add: makes a viewer membership for someone not in the workspace and refuses an inactive one', async () => {
    jest.mocked(activateMembership).mockResolvedValue('wm-new');
    queueReads({ withAdminCheck: false });

    await expect(add(['g1'])).resolves.toBe('wm-new');

    expect(activateMembership).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        workspaceId: 'ws1',
        userId: 'u1',
        role: 'viewer',
        existingActive: 'keep',
        existingInactive: 'refuse',
      }),
    );
    expect(changesWritten()).toEqual([{ groupId: 'g1', membershipId: 'wm-new', effect: 'add' }]);
  });

  it('add: clears a remove override when re-adding a workspace group and skips already-effective groups', async () => {
    jest.mocked(activateMembership).mockResolvedValue('wm1');
    queueReads({
      withAdminCheck: false,
      workspaceGroupIds: ['g-workspace', 'g-taken-out'],
      overrides: [
        { groupId: 'g-taken-out', effect: 'remove' },
        { groupId: 'g-added', effect: 'add' },
      ],
    });

    await add(['g-workspace', 'g-taken-out', 'g-added', 'g-new']);

    expect(changesWritten()).toEqual(
      expect.arrayContaining([
        { groupId: 'g-taken-out', membershipId: 'wm1', effect: null },
        { groupId: 'g-new', membershipId: 'wm1', effect: 'add' },
      ]),
    );
    expect(changesWritten()).toHaveLength(2);
  });
});
