const txSelectMock = jest.fn();
const txInsertMock = jest.fn();
const txUpdateMock = jest.fn();
const txDeleteMock = jest.fn();

const tx = {
  select: (...args: unknown[]) => txSelectMock(...args),
  insert: (...args: unknown[]) => txInsertMock(...args),
  update: (...args: unknown[]) => txUpdateMock(...args),
  delete: (...args: unknown[]) => txDeleteMock(...args),
};

jest.mock('../../../../src/core/db/client', () => ({
  db: {
    transaction: (run: (t: unknown) => Promise<unknown>) => run(tx),
  },
}));

jest.mock('../../../../src/core/db/repos/workspaceGroupRepo', () => ({
  assertFormAdminsKeepMember: jest.fn(),
  lockFormAdmins: jest.fn(),
}));

import { ApiErrorCodes } from '@soba/lib';
import type { Tx } from '../../../../src/core/db/client';
import { ConflictError } from '../../../../src/core/errors';
import { WorkspaceMembershipRole, WorkspaceMembershipStatus } from '../../../../src/core/db/codes';
import {
  assertFormAdminsKeepMember,
  lockFormAdmins,
} from '../../../../src/core/db/repos/workspaceGroupRepo';
import {
  activateMembership,
  removeWorkspaceAccess,
  setWorkspaceAccessGroups,
} from '../../../../src/core/db/repos/workspaceAccessRepo';

const chain = (rows: unknown[] = []) => {
  const end = Promise.resolve(rows) as Promise<unknown[]> & Record<string, jest.Mock>;
  for (const name of [
    'from',
    'innerJoin',
    'where',
    'for',
    'limit',
    'values',
    'onConflictDoNothing',
    'returning',
    'set',
    '$dynamic',
  ]) {
    end[name] = jest.fn(() => end);
  }
  return end;
};

const BASE_ACTIVATE = {
  workspaceId: 'ws1',
  userId: 'u1',
  role: WorkspaceMembershipRole.viewer,
  actorId: 'actor1',
  displayLabel: 'Ana',
};

describe('workspaceAccessRepo', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    txSelectMock.mockReset();
    txInsertMock.mockReset();
    txUpdateMock.mockReset();
    txDeleteMock.mockReset();
    txUpdateMock.mockImplementation(() => chain());
    txDeleteMock.mockImplementation(() => chain());
    jest.mocked(lockFormAdmins).mockResolvedValue('g-admins');
    jest.mocked(assertFormAdminsKeepMember).mockResolvedValue(undefined);
  });

  const queueAddableUser = () => {
    txSelectMock.mockReturnValueOnce(chain([{ id: 'u1' }]));
    txSelectMock.mockReturnValueOnce(chain([{ id: 'ident-1' }]));
  };

  it('activateMembership refuses an existing inactive membership when existingInactive is refuse', async () => {
    queueAddableUser();
    txSelectMock.mockReturnValueOnce(
      chain([{ id: 'wm1', status: WorkspaceMembershipStatus.inactive }]),
    );

    await expect(
      activateMembership(tx as unknown as Tx, {
        ...BASE_ACTIVATE,
        existingActive: 'keep',
        existingInactive: 'refuse',
      }),
    ).rejects.toMatchObject({ code: ApiErrorCodes.member_inactive });
    expect(txUpdateMock).not.toHaveBeenCalled();
  });

  it('activateMembership refuses a raced inactive membership after insert conflict when existingInactive is refuse', async () => {
    queueAddableUser();
    txSelectMock.mockReturnValueOnce(chain([]));
    txInsertMock.mockReturnValueOnce(chain([]));
    txSelectMock.mockReturnValueOnce(
      chain([{ id: 'wm-raced', status: WorkspaceMembershipStatus.inactive }]),
    );

    await expect(
      activateMembership(tx as unknown as Tx, {
        ...BASE_ACTIVATE,
        existingActive: 'keep',
        existingInactive: 'refuse',
      }),
    ).rejects.toMatchObject({ code: ApiErrorCodes.member_inactive });
    expect(txUpdateMock).not.toHaveBeenCalled();
  });

  it('activateMembership reactivates a raced inactive membership after insert conflict when reactivation is allowed', async () => {
    queueAddableUser();
    txSelectMock.mockReturnValueOnce(chain([]));
    txInsertMock.mockReturnValueOnce(chain([]));
    txSelectMock.mockReturnValueOnce(
      chain([{ id: 'wm-raced', status: WorkspaceMembershipStatus.inactive }]),
    );

    await expect(
      activateMembership(tx as unknown as Tx, {
        ...BASE_ACTIVATE,
        existingActive: 'refuse',
      }),
    ).resolves.toBe('wm-raced');
    expect(txUpdateMock).toHaveBeenCalledTimes(1);
  });

  it('activateMembership keeps a raced active membership when existingActive is keep and refuses when refuse', async () => {
    queueAddableUser();
    txSelectMock.mockReturnValueOnce(chain([]));
    txInsertMock.mockReturnValueOnce(chain([]));
    txSelectMock.mockReturnValueOnce(
      chain([{ id: 'wm-raced', status: WorkspaceMembershipStatus.active }]),
    );

    await expect(
      activateMembership(tx as unknown as Tx, {
        ...BASE_ACTIVATE,
        existingActive: 'keep',
      }),
    ).resolves.toBe('wm-raced');
    expect(txUpdateMock).not.toHaveBeenCalled();

    queueAddableUser();
    txSelectMock.mockReturnValueOnce(chain([]));
    txInsertMock.mockReturnValueOnce(chain([]));
    txSelectMock.mockReturnValueOnce(
      chain([{ id: 'wm-raced', status: WorkspaceMembershipStatus.active }]),
    );

    await expect(
      activateMembership(tx as unknown as Tx, {
        ...BASE_ACTIVATE,
        existingActive: 'refuse',
      }),
    ).rejects.toMatchObject({ code: ApiErrorCodes.member_exists });
  });

  it('setWorkspaceAccessGroups refuses removing the workspace owner from Form administrators', async () => {
    // lockActiveMembership -> owner
    txSelectMock.mockReturnValueOnce(
      chain([{ userId: 'u-owner', role: WorkspaceMembershipRole.owner }]),
    );
    // applyGroupSet current workspace group memberships
    txSelectMock.mockReturnValueOnce(
      chain([{ id: 'wgm1', groupId: 'g-admins', status: 'active' }]),
    );

    const write = setWorkspaceAccessGroups({
      workspaceId: 'ws1',
      membershipId: 'wm-owner',
      groupIds: [],
      displayLabel: 'Ana',
    });

    await expect(write).rejects.toBeInstanceOf(ConflictError);
    await expect(write).rejects.toMatchObject({ code: ApiErrorCodes.owner_form_admin_protected });
    expect(txDeleteMock).not.toHaveBeenCalled();
  });

  it('removeWorkspaceAccess allows removing a non-owner member when Form administrators keeps another member', async () => {
    // lockActiveMembership -> viewer
    txSelectMock.mockReturnValueOnce(
      chain([{ userId: 'u2', role: WorkspaceMembershipRole.viewer }]),
    );
    // applyGroupSet current workspace group memberships (none)
    txSelectMock.mockReturnValueOnce(chain([]));

    await expect(
      removeWorkspaceAccess({
        workspaceId: 'ws1',
        membershipId: 'wm2',
        actorId: 'actor1',
        displayLabel: 'Ana',
      }),
    ).resolves.toBeUndefined();
    expect(txUpdateMock).toHaveBeenCalledTimes(2);
  });
});
