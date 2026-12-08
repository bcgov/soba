jest.mock('../../../../src/core/db/client', () => ({ db: {} }));

import { applyOverrideChanges } from '../../../../src/core/db/repos/formGroupOverrideRepo';
import type { Tx } from '../../../../src/core/db/client';

/** A builder chain that resolves to `rows` at whichever method the statement ends on. */
const chain = (rows: unknown[] = []) => {
  const end = Promise.resolve(rows) as Promise<unknown[]> & Record<string, jest.Mock>;
  for (const name of [
    'from',
    'where',
    'orderBy',
    'for',
    'values',
    'onConflictDoUpdate',
    'returning',
    'set',
  ]) {
    end[name] = jest.fn(() => end);
  }
  return end;
};

/**
 * A transaction whose reads return, in order: the form's locked overrides of the groups, then which
 * cleared overrides still have members. Inserts return, in order: the overrides made, then nothing.
 */
const makeTx = (reads: {
  existing?: { id: string; groupId: string }[];
  kept?: { overrideId: string }[];
  created?: { id: string; groupId: string }[];
}) => {
  const overrideInsert = chain(reads.created ?? []);
  const memberInsert = chain();
  const inserts = [overrideInsert, memberInsert];
  const tx = {
    select: jest.fn(() => chain(reads.existing ?? [])),
    selectDistinct: jest.fn(() => chain(reads.kept ?? [])),
    insert: jest.fn(() => inserts.shift() ?? chain()),
    delete: jest.fn(() => chain()),
    update: jest.fn(() => chain()),
  };
  return { tx, overrideInsert, memberInsert };
};

const run = (tx: unknown, changes: Parameters<typeof applyOverrideChanges>[1]['changes']) =>
  applyOverrideChanges(tx as Tx, {
    workspaceId: 'ws1',
    formId: 'f1',
    displayLabel: 'Ana',
    changes,
  });

describe('applyOverrideChanges', () => {
  it('makes the overrides a write needs, in group id order, and writes its members', async () => {
    const { tx, overrideInsert, memberInsert } = makeTx({
      created: [
        { id: 'o-a', groupId: 'g-a' },
        { id: 'o-b', groupId: 'g-b' },
      ],
    });

    await run(tx, [
      { groupId: 'g-b', membershipId: 'wm1', effect: 'remove' },
      { groupId: 'g-a', membershipId: 'wm1', effect: 'add' },
    ]);

    expect(
      overrideInsert.values.mock.calls[0][0].map((row: { groupId: string }) => row.groupId),
    ).toEqual(['g-a', 'g-b']);
    expect(memberInsert.values).toHaveBeenCalledWith([
      expect.objectContaining({
        overrideId: 'o-b',
        workspaceMembershipId: 'wm1',
        effect: 'remove',
      }),
      expect.objectContaining({
        overrideId: 'o-a',
        workspaceMembershipId: 'wm1',
        memberKind: 'user',
        effect: 'add',
        status: 'active',
      }),
    ]);
    // Their earlier rows are replaced first.
    expect(tx.delete).toHaveBeenCalledTimes(1);
    expect(tx.update).not.toHaveBeenCalled();
  });

  it('uses an override the form already has rather than making one', async () => {
    const { tx, overrideInsert } = makeTx({ existing: [{ id: 'o1', groupId: 'g1' }] });

    await run(tx, [{ groupId: 'g1', membershipId: 'wm1', effect: 'add' }]);

    // The only insert is the members', into the override the form has.
    expect(tx.insert).toHaveBeenCalledTimes(1);
    expect(overrideInsert.values).toHaveBeenCalledWith([
      expect.objectContaining({ overrideId: 'o1', effect: 'add' }),
    ]);
  });

  it('retires an override that clearing leaves with no members', async () => {
    const { tx } = makeTx({ existing: [{ id: 'o1', groupId: 'g1' }], kept: [] });

    await run(tx, [{ groupId: 'g1', membershipId: 'wm1', effect: null }]);

    expect(tx.insert).not.toHaveBeenCalled();
    // The member's row, then the override's remaining rows.
    expect(tx.delete).toHaveBeenCalledTimes(2);
    expect(tx.update).toHaveBeenCalledTimes(1);
  });

  it('keeps an override that still has other members', async () => {
    const { tx } = makeTx({
      existing: [{ id: 'o1', groupId: 'g1' }],
      kept: [{ overrideId: 'o1' }],
    });

    await run(tx, [{ groupId: 'g1', membershipId: 'wm1', effect: null }]);

    expect(tx.update).not.toHaveBeenCalled();
  });

  it('does nothing for a clear on a group the form has no override of', async () => {
    const { tx } = makeTx({});

    await run(tx, [{ groupId: 'g1', membershipId: 'wm1', effect: null }]);

    expect(tx.delete).not.toHaveBeenCalled();
    expect(tx.insert).not.toHaveBeenCalled();
  });
});
