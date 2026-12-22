import { z } from 'zod';
import { OffsetPageSchema, makeSortEnum } from './pagination';
import { WORKSPACE_ACCESS_SORT_FIELDS } from '../sort';
import {
  ASSIGNABLE_WORKSPACE_ROLES,
  WORKSPACE_MEMBERSHIP_ROLES,
  WorkspaceMembershipRole,
} from '../permissions/workspaceRoles';

export const WorkspaceAccessSortSchema = makeSortEnum(WORKSPACE_ACCESS_SORT_FIELDS);
export type WorkspaceAccessSort = z.infer<typeof WorkspaceAccessSortSchema>;

/** Who the access list holds: members in at least one group, or every active member. */
export const WORKSPACE_ACCESS_INCLUDE = ['grouped', 'all'] as const;
export const WorkspaceAccessIncludeSchema = z.enum(WORKSPACE_ACCESS_INCLUDE);
export type WorkspaceAccessInclude = z.infer<typeof WorkspaceAccessIncludeSchema>;

export const WorkspaceAccessGroupSchema = z.object({
  id: z.string(),
  name: z.string(),
});
export type WorkspaceAccessGroup = z.infer<typeof WorkspaceAccessGroupSchema>;

/** An active workspace member and the workspace groups they are in. */
export const WorkspaceAccessMemberSchema = z.object({
  membershipId: z.string(),
  userId: z.string(),
  displayLabel: z.string().nullable(),
  email: z.string().nullable(),
  role: z.enum(WORKSPACE_MEMBERSHIP_ROLES),
  groups: z.array(WorkspaceAccessGroupSchema),
});
export type WorkspaceAccessMember = z.infer<typeof WorkspaceAccessMemberSchema>;

export const ListWorkspaceAccessResponseSchema = z.object({
  items: z.array(WorkspaceAccessMemberSchema),
  page: OffsetPageSchema,
  filters: z.object({
    q: z.string().optional(),
    include: WorkspaceAccessIncludeSchema,
    userIds: z.array(z.string()).optional(),
  }),
  sort: WorkspaceAccessSortSchema,
});
export type ListWorkspaceAccessResponse = z.infer<typeof ListWorkspaceAccessResponseSchema>;

const GroupIdsSchema = z.array(z.uuid().toLowerCase()).max(500);

const AssignableRoleSchema = z.enum(ASSIGNABLE_WORKSPACE_ROLES);

export const AddWorkspaceAccessBodySchema = z.object({
  userId: z.uuid().toLowerCase(),
  groupIds: GroupIdsSchema.default([]),
  role: AssignableRoleSchema.default(WorkspaceMembershipRole.viewer),
});
export type AddWorkspaceAccessBody = z.input<typeof AddWorkspaceAccessBodySchema>;

export const SetWorkspaceAccessGroupsBodySchema = z.object({
  groupIds: GroupIdsSchema,
});
export type SetWorkspaceAccessGroupsBody = z.infer<typeof SetWorkspaceAccessGroupsBodySchema>;

export const SetWorkspaceAccessRoleBodySchema = z.object({
  role: AssignableRoleSchema,
});
export type SetWorkspaceAccessRoleBody = z.infer<typeof SetWorkspaceAccessRoleBodySchema>;
