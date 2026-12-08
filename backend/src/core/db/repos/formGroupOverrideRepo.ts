import { and, asc, eq, inArray, or, sql } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { db, type DbOrTx, type Tx } from '../client';
import { formGroupOverrideMembers, formGroupOverrides } from '../schema';
import {
  FormGroupOverrideStatus,
  GroupMemberKind,
  WorkspaceGroupMembershipStatus,
  type FormGroupOverrideEffectCode,
} from '../codes';

/**
 * What a form does to one member's place in one group: put them in it, take them out of it, or
 * leave them as the workspace group has them (null).
 */
export interface OverrideChange {
  groupId: string;
  membershipId: string;
  effect: FormGroupOverrideEffectCode | null;
}

interface OverrideScope {
  workspaceId: string;
  formId: string;
  displayLabel: string | null;
}

/** The form's active overrides of the groups, by group id, locked in group id order. */
const lockOverrides = async (
  tx: Tx,
  formId: string,
  groupIds: string[],
): Promise<Map<string, string>> => {
  if (!groupIds.length) return new Map();
  const rows = await tx
    .select({ id: formGroupOverrides.id, groupId: formGroupOverrides.groupId })
    .from(formGroupOverrides)
    .where(
      and(
        eq(formGroupOverrides.formId, formId),
        inArray(formGroupOverrides.groupId, groupIds),
        eq(formGroupOverrides.status, FormGroupOverrideStatus.active),
      ),
    )
    .orderBy(asc(formGroupOverrides.groupId))
    .for('update');
  return new Map(rows.map((row) => [row.groupId, row.id]));
};

/**
 * Makes an active override of each group, by group id. One a concurrent write made first is locked
 * and used instead, so writes for the same form and group apply in turn.
 */
const createOverrides = async (
  tx: Tx,
  scope: OverrideScope,
  groupIds: string[],
): Promise<Map<string, string>> => {
  if (!groupIds.length) return new Map();
  const rows = await tx
    .insert(formGroupOverrides)
    .values(
      groupIds.map((groupId) => ({
        id: uuidv7(),
        workspaceId: scope.workspaceId,
        formId: scope.formId,
        groupId,
        status: FormGroupOverrideStatus.active,
        createdBy: scope.displayLabel,
        updatedBy: scope.displayLabel,
      })),
    )
    .onConflictDoUpdate({
      target: [formGroupOverrides.formId, formGroupOverrides.groupId],
      targetWhere: sql`${formGroupOverrides.status} = 'active'`,
      set: { updatedBy: scope.displayLabel, updatedAt: new Date() },
    })
    .returning({ id: formGroupOverrides.id, groupId: formGroupOverrides.groupId });
  return new Map(rows.map((row) => [row.groupId, row.id]));
};

/** Sets the overrides inactive, with their members, so the form has those groups as they are. */
const retireOverrides = async (tx: Tx, overrideIds: string[], displayLabel: string | null) => {
  if (!overrideIds.length) return;
  await tx
    .delete(formGroupOverrideMembers)
    .where(inArray(formGroupOverrideMembers.overrideId, overrideIds));
  await tx
    .update(formGroupOverrides)
    .set({
      status: FormGroupOverrideStatus.inactive,
      updatedBy: displayLabel,
      updatedAt: new Date(),
    })
    .where(inArray(formGroupOverrides.id, overrideIds));
};

/**
 * Writes each change into the form's override of its group, making the override when a change needs
 * one. A member's earlier row in that override is replaced, whatever its status: the unique index
 * covers every status. An override that only lost members and has none left is retired. Overrides
 * are locked in group id order, so two writes take them in the same order.
 */
export const applyOverrideChanges = async (
  tx: Tx,
  args: OverrideScope & { changes: OverrideChange[] },
): Promise<void> => {
  const groupIds = [...new Set(args.changes.map((change) => change.groupId))].sort((a, b) =>
    a.localeCompare(b),
  );
  const writes = args.changes.filter((change) => change.effect !== null);
  const existing = await lockOverrides(tx, args.formId, groupIds);
  const needed = groupIds.filter(
    (groupId) => !existing.has(groupId) && writes.some((change) => change.groupId === groupId),
  );
  const overrideIds = new Map([...existing, ...(await createOverrides(tx, args, needed))]);
  const touched = args.changes.filter((change) => overrideIds.has(change.groupId));
  if (!touched.length) return;
  const overrideOf = (change: OverrideChange) => overrideIds.get(change.groupId) as string;

  await tx
    .delete(formGroupOverrideMembers)
    .where(
      or(
        ...touched.map((change) =>
          and(
            eq(formGroupOverrideMembers.overrideId, overrideOf(change)),
            eq(formGroupOverrideMembers.workspaceMembershipId, change.membershipId),
          ),
        ),
      ),
    );
  if (writes.length) {
    await tx.insert(formGroupOverrideMembers).values(
      writes.map((change) => ({
        id: uuidv7(),
        workspaceId: args.workspaceId,
        overrideId: overrideOf(change),
        memberKind: GroupMemberKind.user,
        workspaceMembershipId: change.membershipId,
        effect: change.effect as FormGroupOverrideEffectCode,
        status: WorkspaceGroupMembershipStatus.active,
        createdBy: args.displayLabel,
        updatedBy: args.displayLabel,
      })),
    );
  }

  const onlyCleared = [...existing]
    .filter(([groupId]) => !writes.some((change) => change.groupId === groupId))
    .map(([, overrideId]) => overrideId);
  if (!onlyCleared.length) return;
  const kept = await tx
    .selectDistinct({ overrideId: formGroupOverrideMembers.overrideId })
    .from(formGroupOverrideMembers)
    .where(
      and(
        inArray(formGroupOverrideMembers.overrideId, onlyCleared),
        eq(formGroupOverrideMembers.status, WorkspaceGroupMembershipStatus.active),
      ),
    );
  const keptIds = new Set(kept.map((row) => row.overrideId));
  await retireOverrides(
    tx,
    onlyCleared.filter((overrideId) => !keptIds.has(overrideId)),
    args.displayLabel,
  );
};

/** Removes a form's override of a group, so the form has the workspace group's members again. */
export const clearOverride = async (args: {
  workspaceId: string;
  formId: string;
  groupId: string;
  displayLabel: string | null;
  executor?: DbOrTx;
}): Promise<void> => {
  const executor = args.executor ?? db;
  await executor.transaction(async (tx) => {
    const existing = await lockOverrides(tx, args.formId, [args.groupId]);
    await retireOverrides(tx, [...existing.values()], args.displayLabel);
  });
};
