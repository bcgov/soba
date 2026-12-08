import { and, eq, exists, isNotNull, isNull, notInArray } from 'drizzle-orm';
import { ApiErrorCodes } from '@soba/lib';
import { db, type Tx } from '../client';
import {
  appUsers,
  formGroupOverrides,
  forms,
  rolePermissions,
  userIdentities,
  workspaceGroupMemberships,
  workspaceGroups,
  workspaceMemberships,
} from '../schema';
import {
  AppUserStatus,
  FormGroupOverrideStatus,
  Permissions,
  WorkspaceMembershipStatus,
} from '../codes';
import { ConflictError } from '../../errors';
import { FORM_ADMIN_REQUIRED } from '../../messages';
import {
  activeGroup,
  activeUserGroupMembership,
  effectiveGroups,
  withRolePermissions,
} from './formAccessRepo';

const signedInUser = () =>
  exists(
    db
      .select({ id: userIdentities.id })
      .from(userIdentities)
      .where(and(eq(userIdentities.userId, appUsers.id), isNotNull(userIdentities.firstSignInAt))),
  );

/** Which of `formIds` have at least one active user who has signed in holding `*` on the form. */
export const formsWithSignedInAdmin = async (
  tx: Tx,
  workspaceId: string,
  formIds: string[],
): Promise<string[]> => {
  if (!formIds.length) return [];
  const admins = effectiveGroups(null, {
    workspaceId,
    formIds,
    permissionCode: Permissions.all,
    liveFormsOnly: true,
  }).as('form_admin_group');
  const rows = await tx
    .selectDistinct({ formId: admins.formId })
    .from(admins)
    .innerJoin(
      appUsers,
      and(eq(appUsers.id, admins.userId), eq(appUsers.status, AppUserStatus.active)),
    )
    .where(signedInUser());
  return rows.map((row) => row.formId);
};

/** True when an active signed-in workspace member holds `*` through a workspace group. */
const hasWorkspaceSignedInAdmin = async (tx: Tx, workspaceId: string): Promise<boolean> => {
  const rows = await withRolePermissions(
    tx
      .select({ userId: workspaceMemberships.userId })
      .from(workspaceMemberships)
      .innerJoin(
        appUsers,
        and(
          eq(appUsers.id, workspaceMemberships.userId),
          eq(appUsers.status, AppUserStatus.active),
        ),
      )
      .innerJoin(workspaceGroupMemberships, activeUserGroupMembership)
      .innerJoin(workspaceGroups, activeGroup(workspaceGroupMemberships.groupId))
      .$dynamic(),
    workspaceGroups.id,
  )
    .where(
      and(
        eq(workspaceMemberships.workspaceId, workspaceId),
        eq(workspaceMemberships.status, WorkspaceMembershipStatus.active),
        eq(rolePermissions.permissionCode, Permissions.all),
        signedInUser(),
      ),
    )
    .limit(1);
  return rows.length > 0;
};

/**
 * Runs `write`, refusing it when any form in `formIds` had a signed-in form administrator before
 * and would be left without one. A form that already had none is not held to it, so it can be put
 * right. Callers must hold the workspace's Form administrators lock first.
 */
export const keepingFormAdmins = async (
  tx: Tx,
  workspaceId: string,
  formIds: string[],
  write: () => Promise<void>,
): Promise<void> => {
  const before = await formsWithSignedInAdmin(tx, workspaceId, formIds);
  await write();
  if (!before.length) return;
  const after = new Set(await formsWithSignedInAdmin(tx, workspaceId, before));
  if (before.some((formId) => !after.has(formId))) {
    throw new ConflictError(FORM_ADMIN_REQUIRED, ApiErrorCodes.form_admin_required);
  }
};

/**
 * Runs `write`, refusing it when any live form in the workspace (overridden or inheriting workspace
 * groups) had a signed-in form administrator before and would be left without one. Callers must
 * hold the workspace's Form administrators lock first.
 */
export const keepingWorkspaceFormAdmins = async (
  tx: Tx,
  workspaceId: string,
  write: () => Promise<void>,
): Promise<void> => {
  const overriddenRows = await tx
    .selectDistinct({ formId: formGroupOverrides.formId })
    .from(formGroupOverrides)
    .innerJoin(forms, and(eq(forms.id, formGroupOverrides.formId), isNull(forms.deletedAt)))
    .where(
      and(
        eq(formGroupOverrides.workspaceId, workspaceId),
        eq(formGroupOverrides.status, FormGroupOverrideStatus.active),
      ),
    );
  const overriddenFormIds = overriddenRows.map((row) => row.formId);
  const plainRows = await tx
    .select({ id: forms.id })
    .from(forms)
    .where(
      and(
        eq(forms.workspaceId, workspaceId),
        isNull(forms.deletedAt),
        overriddenFormIds.length ? notInArray(forms.id, overriddenFormIds) : undefined,
      ),
    )
    .limit(1);
  const hasPlainForms = plainRows.length > 0;

  if (!overriddenFormIds.length && !hasPlainForms) {
    await write();
    return;
  }

  const beforeForms = await formsWithSignedInAdmin(tx, workspaceId, overriddenFormIds);
  const beforeWorkspace = hasPlainForms ? await hasWorkspaceSignedInAdmin(tx, workspaceId) : false;

  await write();

  if (beforeWorkspace && !(await hasWorkspaceSignedInAdmin(tx, workspaceId))) {
    throw new ConflictError(FORM_ADMIN_REQUIRED, ApiErrorCodes.form_admin_required);
  }
  if (!beforeForms.length) return;
  const afterForms = new Set(await formsWithSignedInAdmin(tx, workspaceId, beforeForms));
  if (beforeForms.some((formId) => !afterForms.has(formId))) {
    throw new ConflictError(FORM_ADMIN_REQUIRED, ApiErrorCodes.form_admin_required);
  }
};
