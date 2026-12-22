import { ApiErrorCodes, type ApiErrorCode } from './codes';

/** A member's standing in a workspace (workspace_membership.role). */
export const WorkspaceMembershipRole = {
  owner: 'owner',
  admin: 'admin',
  member: 'member',
  viewer: 'viewer',
} as const;
export type WorkspaceMembershipRoleCode =
  (typeof WorkspaceMembershipRole)[keyof typeof WorkspaceMembershipRole];

export const WORKSPACE_MEMBERSHIP_ROLES = [
  WorkspaceMembershipRole.owner,
  WorkspaceMembershipRole.admin,
  WorkspaceMembershipRole.member,
  WorkspaceMembershipRole.viewer,
] as const;

/** The roles a workspace manager gives. Member is left out until what it allows is defined. */
export const ASSIGNABLE_WORKSPACE_ROLES = [
  WorkspaceMembershipRole.owner,
  WorkspaceMembershipRole.admin,
  WorkspaceMembershipRole.viewer,
] as const;
export type AssignableWorkspaceRole = (typeof ASSIGNABLE_WORKSPACE_ROLES)[number];

/** The owner role alone. */
export const isWorkspaceOwnerRole = (role: string | null | undefined): boolean =>
  role === WorkspaceMembershipRole.owner;

/** Owner or admin: managing the workspace's settings, groups, roles, people and jobs. */
export const isWorkspaceManageRole = (role: string | null | undefined): boolean =>
  role === WorkspaceMembershipRole.owner || role === WorkspaceMembershipRole.admin;

/** Owner, admin or member: reading the workspace's members and groups. A viewer may not. */
export const isWorkspacePeopleReadRole = (role: string | null | undefined): boolean =>
  isWorkspaceManageRole(role) || role === WorkspaceMembershipRole.member;

/**
 * Whether a change to a member goes ahead, is refused for this caller (403), or is refused because
 * the member is the caller (409).
 */
export const WorkspaceMemberChangeStatus = {
  allowed: 'allowed',
  denied: 'denied',
  protected: 'protected',
} as const;

export type WorkspaceMemberChange =
  | { status: typeof WorkspaceMemberChangeStatus.allowed }
  | {
      status:
        | typeof WorkspaceMemberChangeStatus.denied
        | typeof WorkspaceMemberChangeStatus.protected;
      code: ApiErrorCode;
    };

/** The caller and the member a role change or removal is for. */
export interface WorkspaceMemberFacts {
  /** The caller's workspace role is null when they hold none. */
  actor: { userId: string; role: string | null };
  /** For an add, the person is not a member yet: their user id and role are null. */
  member: { userId: string | null; role: string | null };
}

const ALLOWED: WorkspaceMemberChange = { status: WorkspaceMemberChangeStatus.allowed };

const denied = (code: ApiErrorCode): WorkspaceMemberChange => ({
  status: WorkspaceMemberChangeStatus.denied,
  code,
});

const isAllowed = (change: WorkspaceMemberChange): boolean =>
  change.status === WorkspaceMemberChangeStatus.allowed;

/** Only a manager acts on members, no one acts on themself, and only an owner acts on an owner. */
const memberChangeStatusOf = ({ actor, member }: WorkspaceMemberFacts): WorkspaceMemberChange => {
  if (!isWorkspaceManageRole(actor.role)) return denied(ApiErrorCodes.workspace_manage_denied);
  if (member.userId === actor.userId) {
    return {
      status: WorkspaceMemberChangeStatus.protected,
      code: ApiErrorCodes.member_protected,
    };
  }
  if (isWorkspaceOwnerRole(member.role) && !isWorkspaceOwnerRole(actor.role)) {
    return denied(ApiErrorCodes.owner_role_denied);
  }
  return ALLOWED;
};

/**
 * Whether the caller may give the member `role`, on an add or a change. Only an owner makes an
 * owner. Giving a member the role they hold is allowed, and changes nothing.
 */
export const changeWorkspaceRoleStatusOf = (
  facts: WorkspaceMemberFacts,
  role: AssignableWorkspaceRole,
): WorkspaceMemberChange => {
  const change = memberChangeStatusOf(facts);
  if (!isAllowed(change)) return change;
  if (isWorkspaceOwnerRole(role) && !isWorkspaceOwnerRole(facts.actor.role)) {
    return denied(ApiErrorCodes.owner_role_denied);
  }
  return ALLOWED;
};

export const canChangeWorkspaceRole = (
  facts: WorkspaceMemberFacts,
  role: AssignableWorkspaceRole,
): boolean => isAllowed(changeWorkspaceRoleStatusOf(facts, role));

/** The roles the caller may give the member, in ASSIGNABLE_WORKSPACE_ROLES order. */
export const assignableWorkspaceRolesFor = (
  facts: WorkspaceMemberFacts,
): AssignableWorkspaceRole[] =>
  ASSIGNABLE_WORKSPACE_ROLES.filter((role) => canChangeWorkspaceRole(facts, role));

/** Whether the caller may remove the member from the workspace. */
export const removeWorkspaceMemberStatusOf = (facts: WorkspaceMemberFacts): WorkspaceMemberChange =>
  memberChangeStatusOf(facts);

export const canRemoveWorkspaceMember = (facts: WorkspaceMemberFacts): boolean =>
  isAllowed(removeWorkspaceMemberStatusOf(facts));
