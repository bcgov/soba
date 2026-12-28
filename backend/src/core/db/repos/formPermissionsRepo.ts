import {
  and,
  asc,
  count,
  eq,
  exists,
  ilike,
  inArray,
  isNotNull,
  ne,
  notExists,
  or,
  sql,
} from 'drizzle-orm';
import { unionAll } from 'drizzle-orm/pg-core';
import {
  ApiErrorCodes,
  canChangeFormGroup,
  FORM_PERMISSIONS_SORT_FIELDS,
  GuardedGroupPermissions,
  type FormGroupSource,
  type SortLocale,
  type SortToken,
} from '@soba/lib';
import { db, type DbOrTx, type Tx } from '../client';
import { collated, likePattern, orderByForSort, type SortColumns } from '../listSort';
import { readListPage } from '../listRead';
import {
  appUsers,
  formGroupOverrideMembers,
  formGroupOverrides,
  roles,
  rolePermissions,
  userIdentities,
  workspaceGroupMemberships,
  workspaceGroups,
  workspaceMemberships,
} from '../schema';
import {
  AppUserStatus,
  FormGroupOverrideEffect,
  GroupMemberKind,
  Permissions,
  WorkspaceGroupMembershipStatus,
  WorkspaceGroupStatus,
  WorkspaceMembershipRole,
  WorkspaceMembershipStatus,
  type FormGroupOverrideEffectCode,
} from '../codes';
import { ConflictError, ForbiddenError } from '../../errors';
import { FORM_ADMIN_REQUIRED, GUARDED_GROUP_DENIED } from '../../messages';
import {
  activeGroup,
  activeOverrideMember,
  activeOverrideOf,
  activeUserGroupMembership,
  effectiveGroups,
  withRolePermissions,
} from './formAccessRepo';
import { applyOverrideChanges, type OverrideChange } from './formGroupOverrideRepo';
import { lockFormAdmins } from './workspaceGroupRepo';
import { activateMembership, lockActiveGroups, lockActiveMembership } from './workspaceAccessRepo';

export type FormPermissionsSortField = (typeof FORM_PERMISSIONS_SORT_FIELDS)[number];
export type FormPermissionsSort = SortToken<FormPermissionsSortField>;

const SORT_COLUMNS: SortColumns<FormPermissionsSortField> = {
  // A user who has never signed in has no label yet.
  displayLabel: { column: appUsers.displayLabel, nullable: true, linguistic: true },
};

const emailOf = sql<string | null>`${appUsers.profile}->>'email'`;

/** The form, and the workspace it is in. */
export interface FormRef {
  workspaceId: string;
  formId: string;
}

export interface FormPermissionsGroup {
  id: string;
  name: string;
  source: FormGroupSource;
}

export interface FormPermissionsRow {
  membershipId: string;
  userId: string;
  displayLabel: string | null;
  email: string | null;
  groups: FormPermissionsGroup[];
}

type MemberColumnsRow = Omit<FormPermissionsRow, 'groups'>;

const memberColumns = {
  membershipId: workspaceMemberships.id,
  userId: workspaceMemberships.userId,
  displayLabel: appUsers.displayLabel,
  email: emailOf,
};

const activeMembersOf = (workspaceId: string) =>
  and(
    eq(workspaceMemberships.workspaceId, workspaceId),
    eq(workspaceMemberships.status, WorkspaceMembershipStatus.active),
  );

/**
 * Each active member's place in each active group on the form, with where it comes from: the
 * workspace group's members (`removed` where the form takes them out), and those the form adds who
 * are not in the workspace group. Its columns are named so that no table's match them.
 */
const formGroupRows = (ref: FormRef) => {
  const membershipId = sql<string>`${workspaceMemberships.id}`.as('form_group_membership_id');
  const groupId = sql<string>`${workspaceGroups.id}`.as('form_group_group_id');
  const removedOnForm = exists(
    db
      .select({ id: formGroupOverrideMembers.id })
      .from(formGroupOverrideMembers)
      .innerJoin(formGroupOverrides, activeOverrideOf(formGroupOverrideMembers.overrideId))
      .where(
        and(
          eq(formGroupOverrides.formId, ref.formId),
          eq(formGroupOverrides.groupId, workspaceGroups.id),
          activeOverrideMember(workspaceMemberships.id, FormGroupOverrideEffect.remove),
        ),
      ),
  );
  const fromWorkspace = db
    .select({
      membershipId,
      groupId,
      source:
        sql<FormGroupSource>`case when ${removedOnForm} then 'removed' else 'workspace' end`.as(
          'form_group_source',
        ),
    })
    .from(workspaceMemberships)
    .innerJoin(workspaceGroupMemberships, activeUserGroupMembership)
    .innerJoin(workspaceGroups, activeGroup(workspaceGroupMemberships.groupId))
    .where(activeMembersOf(ref.workspaceId));
  const addedOnForm = db
    .select({
      membershipId,
      groupId,
      source: sql<FormGroupSource>`'added'`.as('form_group_source'),
    })
    .from(workspaceMemberships)
    .innerJoin(
      formGroupOverrideMembers,
      activeOverrideMember(workspaceMemberships.id, FormGroupOverrideEffect.add),
    )
    .innerJoin(
      formGroupOverrides,
      and(
        activeOverrideOf(formGroupOverrideMembers.overrideId),
        eq(formGroupOverrides.formId, ref.formId),
      ),
    )
    .innerJoin(workspaceGroups, activeGroup(formGroupOverrides.groupId))
    .where(
      and(
        activeMembersOf(ref.workspaceId),
        // Already in the workspace group, they are listed from there.
        notExists(
          db
            .select({ id: workspaceGroupMemberships.id })
            .from(workspaceGroupMemberships)
            .where(
              and(
                activeUserGroupMembership,
                eq(workspaceGroupMemberships.groupId, workspaceGroups.id),
              ),
            ),
        ),
      ),
    );
  return unionAll(fromWorkspace, addedOnForm).as('form_group_row');
};

/** Whether a search term names a permission, so groups holding `*` match it too. */
const namesAPermission = (term: string): boolean => {
  const needle = term.toLowerCase();
  return Object.values(Permissions).some(
    (code) =>
      code !== Permissions.all &&
      (code.includes(needle) || code.replaceAll('_', ' ').includes(needle)),
  );
};

/**
 * The outer workspace_membership row matches `term`: by name or email, by the name of a group it
 * has a place in on the form, or by a permission code or role name of a group it is in there.
 */
const matchesSearch = (ref: FormRef, term: string) => {
  const pattern = likePattern(term);
  const groupRows = formGroupRows(ref);
  const ownRow = eq(groupRows.membershipId, workspaceMemberships.id);
  const permissionMatch = or(
    ilike(rolePermissions.permissionCode, pattern),
    ilike(sql`replace(${rolePermissions.permissionCode}, '_', ' ')`, pattern),
    ilike(roles.name, pattern),
    namesAPermission(term) ? eq(rolePermissions.permissionCode, Permissions.all) : undefined,
  );
  return or(
    ilike(appUsers.displayLabel, pattern),
    ilike(emailOf, pattern),
    exists(
      db
        .select({ id: workspaceGroups.id })
        .from(groupRows)
        .innerJoin(workspaceGroups, eq(workspaceGroups.id, groupRows.groupId))
        .where(and(ownRow, ilike(workspaceGroups.name, pattern))),
    ),
    exists(
      withRolePermissions(
        db.select({ code: rolePermissions.permissionCode }).from(groupRows).$dynamic(),
        groupRows.groupId,
      ).where(and(ownRow, ne(groupRows.source, 'removed'), permissionMatch)),
    ),
  );
};

/** The outer workspace_membership row has a place in a group on the form. */
const onForm = (ref: FormRef) => {
  const groupRows = formGroupRows(ref);
  return exists(
    db
      .select({ id: groupRows.membershipId })
      .from(groupRows)
      .where(eq(groupRows.membershipId, workspaceMemberships.id)),
  );
};

/** The members, in the order given, with their groups on the form by name. */
const withFormGroups = async (
  executor: DbOrTx,
  ref: FormRef,
  members: MemberColumnsRow[],
  locale: SortLocale,
): Promise<FormPermissionsRow[]> => {
  if (!members.length) return [];
  const groupRows = formGroupRows(ref);
  const rows = await executor
    .select({
      membershipId: groupRows.membershipId,
      id: workspaceGroups.id,
      name: workspaceGroups.name,
      source: groupRows.source,
    })
    .from(groupRows)
    .innerJoin(workspaceGroups, eq(workspaceGroups.id, groupRows.groupId))
    .where(
      inArray(
        groupRows.membershipId,
        members.map((member) => member.membershipId),
      ),
    )
    .orderBy(asc(collated(workspaceGroups.name, locale)), asc(workspaceGroups.id));

  return members.map((member) => ({
    ...member,
    groups: rows
      .filter((row) => row.membershipId === member.membershipId)
      .map(({ id, name, source }) => ({ id, name, source })),
  }));
};

export interface ListFormPermissionsInput extends FormRef {
  offset: number;
  limit: number;
  sort: FormPermissionsSort;
  locale: SortLocale;
  q?: string;
}

/**
 * One page of the workspace's active members who have a place in a group on the form, including
 * one the form takes them out of, each with those groups.
 */
export const listFormPermissions = async (
  input: ListFormPermissionsInput,
): Promise<{ items: FormPermissionsRow[]; total: number }> => {
  const where = and(
    activeMembersOf(input.workspaceId),
    onForm(input),
    input.q ? matchesSearch(input, input.q) : undefined,
  );

  return readListPage(async (tx) => {
    const members = await tx
      .select(memberColumns)
      .from(workspaceMemberships)
      .innerJoin(appUsers, eq(appUsers.id, workspaceMemberships.userId))
      .where(where)
      .orderBy(...orderByForSort(SORT_COLUMNS, input.sort, workspaceMemberships.id, input.locale))
      .limit(input.limit)
      .offset(input.offset);
    const totals = await tx
      .select({ total: count() })
      .from(workspaceMemberships)
      .innerJoin(appUsers, eq(appUsers.id, workspaceMemberships.userId))
      .where(where);
    return {
      items: await withFormGroups(tx, input, members, input.locale),
      total: totals[0]?.total ?? 0,
    };
  });
};

/**
 * One active member with their groups on the form, which may be none. Null if the membership isn't
 * active in the workspace.
 */
export const getFormPermissionsMember = async (
  ref: FormRef,
  membershipId: string,
  locale: SortLocale,
): Promise<FormPermissionsRow | null> => {
  const members = await db
    .select(memberColumns)
    .from(workspaceMemberships)
    .innerJoin(appUsers, eq(appUsers.id, workspaceMemberships.userId))
    .where(and(activeMembersOf(ref.workspaceId), eq(workspaceMemberships.id, membershipId)));
  const [member] = await withFormGroups(db, ref, members, locale);
  return member ?? null;
};

/** The groups among `groupIds` whose active roles grant a permission in GuardedGroupPermissions. */
const guardedGroupsAmong = async (executor: DbOrTx, groupIds: string[]): Promise<Set<string>> => {
  if (!groupIds.length) return new Set();
  const rows = await withRolePermissions(
    executor.selectDistinct({ groupId: workspaceGroups.id }).from(workspaceGroups).$dynamic(),
    workspaceGroups.id,
  ).where(
    and(
      inArray(workspaceGroups.id, groupIds),
      inArray(rolePermissions.permissionCode, [...GuardedGroupPermissions]),
    ),
  );
  return new Set(rows.map((row) => row.groupId));
};

/**
 * The workspace's active groups by name, up to `limit`, for choosing a member's groups on a form.
 * `guarded`: the group's roles grant a permission in GuardedGroupPermissions. `truncated` when
 * there are more.
 */
export const listFormGroupChoices = async (
  workspaceId: string,
  limit: number,
  locale: SortLocale,
): Promise<{ items: { id: string; name: string; guarded: boolean }[]; truncated: boolean }> => {
  const rows = await db
    .select({ id: workspaceGroups.id, name: workspaceGroups.name })
    .from(workspaceGroups)
    .where(
      and(
        eq(workspaceGroups.workspaceId, workspaceId),
        eq(workspaceGroups.status, WorkspaceGroupStatus.active),
      ),
    )
    .orderBy(asc(collated(workspaceGroups.name, locale)), asc(workspaceGroups.id))
    .limit(limit + 1);
  const items = rows.slice(0, limit);
  const guarded = await guardedGroupsAmong(
    db,
    items.map((row) => row.id),
  );
  return {
    items: items.map((row) => ({ ...row, guarded: guarded.has(row.id) })),
    truncated: rows.length > limit,
  };
};

/** Refuses with 403 when the caller may not change one of `groupIds` (canChangeFormGroup). */
const assertMayChangeGroups = async (
  tx: Tx,
  groupIds: string[],
  callerPermissions: ReadonlySet<string>,
): Promise<void> => {
  // A form administrator may change any group, so only others need the groups' grants read.
  if (canChangeFormGroup(callerPermissions, true)) return;
  const guarded = await guardedGroupsAmong(tx, groupIds);
  if (groupIds.some((id) => !canChangeFormGroup(callerPermissions, guarded.has(id)))) {
    throw new ForbiddenError(GUARDED_GROUP_DENIED, ApiErrorCodes.guarded_group_denied);
  }
};

interface FormGroupChangesArgs extends FormRef {
  membershipId: string;
  add: string[];
  remove: string[];
  displayLabel: string | null;
  /** The caller's permission codes on the form. */
  callerPermissions: ReadonlySet<string>;
}

/**
 * Applies form-level group additions and removals for `membershipId` without touching groups not
 * named in `add` or `remove`. For a group in `add`: clears any `remove` override if the member is
 * in the workspace group, otherwise writes an `add` override. For a group in `remove`: writes a
 * `remove` override if the member is in the workspace group, otherwise clears any `add` override.
 * Refuses a group the caller may not change, even when the member's place in it would not change.
 */
const applyFormGroupChanges = async (tx: Tx, args: FormGroupChangesArgs): Promise<void> => {
  const toAdd = new Set(args.add);
  const toRemove = new Set(args.remove);
  const touched = await lockActiveGroups(tx, args.workspaceId, [...toAdd, ...toRemove]);
  if (!touched.length) return;
  await assertMayChangeGroups(tx, touched, args.callerPermissions);

  const workspaceRows = await tx
    .select({ groupId: workspaceGroups.id })
    .from(workspaceGroupMemberships)
    .innerJoin(workspaceGroups, activeGroup(workspaceGroupMemberships.groupId))
    .where(
      and(
        eq(workspaceGroupMemberships.workspaceMembershipId, args.membershipId),
        eq(workspaceGroupMemberships.memberKind, GroupMemberKind.user),
        eq(workspaceGroupMemberships.status, WorkspaceGroupMembershipStatus.active),
        inArray(workspaceGroups.id, touched),
      ),
    );
  const overrideRows = await tx
    .select({ groupId: formGroupOverrides.groupId, effect: formGroupOverrideMembers.effect })
    .from(formGroupOverrideMembers)
    .innerJoin(
      formGroupOverrides,
      and(
        activeOverrideOf(formGroupOverrideMembers.overrideId),
        eq(formGroupOverrides.formId, args.formId),
        inArray(formGroupOverrides.groupId, touched),
      ),
    )
    .where(
      and(
        eq(formGroupOverrideMembers.workspaceMembershipId, args.membershipId),
        eq(formGroupOverrideMembers.memberKind, GroupMemberKind.user),
        eq(formGroupOverrideMembers.status, WorkspaceGroupMembershipStatus.active),
      ),
    );

  const inWorkspace = new Set(workspaceRows.map((row) => row.groupId));
  const current = new Map(overrideRows.map((row) => [row.groupId, row.effect]));

  const effectFor = (groupId: string): FormGroupOverrideEffectCode | null => {
    const isWanted = toAdd.has(groupId);
    if (inWorkspace.has(groupId)) return isWanted ? null : FormGroupOverrideEffect.remove;
    return isWanted ? FormGroupOverrideEffect.add : null;
  };
  const changes: OverrideChange[] = touched
    .map((groupId) => ({ groupId, membershipId: args.membershipId, effect: effectFor(groupId) }))
    .filter((change) => (current.get(change.groupId) ?? null) !== change.effect);
  if (changes.length) {
    await applyOverrideChanges(tx, {
      workspaceId: args.workspaceId,
      formId: args.formId,
      changes,
      displayLabel: args.displayLabel,
    });
  }
};

/** True when an active user who has signed in holds `*` on the form, with its overrides applied. */
const hasSignedInFormAdmin = async (tx: Tx, ref: FormRef): Promise<boolean> => {
  const admins = effectiveGroups(null, {
    workspaceId: ref.workspaceId,
    formIds: [ref.formId],
    permissionCode: Permissions.all,
    liveFormsOnly: true,
  }).as('form_admin_group');
  const signedIn = exists(
    db
      .select({ id: userIdentities.id })
      .from(userIdentities)
      .where(and(eq(userIdentities.userId, appUsers.id), isNotNull(userIdentities.firstSignInAt))),
  );
  const rows = await tx
    .select({ userId: admins.userId })
    .from(admins)
    .innerJoin(
      appUsers,
      and(eq(appUsers.id, admins.userId), eq(appUsers.status, AppUserStatus.active)),
    )
    .where(signedIn)
    .limit(1);
  return rows.length > 0;
};

/**
 * Runs `write`, refusing it when the form had a form administrator who has signed in and would be
 * left without one. A form that already had none is not held to it, so it can be put right.
 * Callers must hold the workspace's Form administrators lock first.
 */
const keepingSignedInFormAdmin = async (
  tx: Tx,
  ref: FormRef,
  write: () => Promise<void>,
): Promise<void> => {
  const before = await hasSignedInFormAdmin(tx, ref);
  await write();
  if (before && !(await hasSignedInFormAdmin(tx, ref))) {
    throw new ConflictError(FORM_ADMIN_REQUIRED, ApiErrorCodes.form_admin_required);
  }
};

/**
 * Adds and removes groups for an active member on the form, on that form only, leaving unlisted
 * groups as they are. Refuses a group the caller may not change, and to leave the form without a
 * form administrator who has signed in.
 */
export const patchFormMemberGroups = (args: FormGroupChangesArgs): Promise<void> =>
  db.transaction(async (tx) => {
    await lockActiveMembership(tx, args.workspaceId, args.membershipId);
    if (!args.add.length && !args.remove.length) return;
    if (args.remove.length) {
      await lockFormAdmins(tx, args.workspaceId);
      await keepingSignedInFormAdmin(tx, args, () => applyFormGroupChanges(tx, args));
      return;
    }
    await applyFormGroupChanges(tx, args);
  });

/**
 * Puts the user in `groupIds` on the form, on that form only, keeping the groups they already have
 * there. A user who has no membership in the workspace joins as a viewer in no workspace group,
 * which gives them nothing on any other form. Refuses an inactive workspace membership so the tab
 * cannot undo a workspace manager's removal, and a group the caller may not change.
 * Returns the membership id.
 */
export const addFormMember = (
  args: FormRef & {
    userId: string;
    groupIds: string[];
    actorId: string;
    displayLabel: string | null;
    callerPermissions: ReadonlySet<string>;
  },
): Promise<string> =>
  db.transaction(async (tx) => {
    const membershipId = await activateMembership(tx, {
      ...args,
      role: WorkspaceMembershipRole.viewer,
      existingActive: 'keep',
      existingInactive: 'refuse',
    });
    await applyFormGroupChanges(tx, {
      ...args,
      membershipId,
      add: args.groupIds,
      remove: [],
    });
    return membershipId;
  });
