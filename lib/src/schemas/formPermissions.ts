import { z } from 'zod';
import { OffsetPageSchema, makeSortEnum } from './pagination';
import { FORM_PERMISSIONS_SORT_FIELDS } from '../sort';

export const FormPermissionsSortSchema = makeSortEnum(FORM_PERMISSIONS_SORT_FIELDS);
export type FormPermissionsSort = z.infer<typeof FormPermissionsSortSchema>;

/**
 * Where a member's place in a group on one form comes from. `workspace`: the workspace group has
 * them and the form leaves them in it. `added`: the form puts them in it, on that form only.
 * `removed`: the workspace group has them and the form takes them out of it, on that form only.
 */
export const FORM_GROUP_SOURCES = ['workspace', 'added', 'removed'] as const;
export const FormGroupSourceSchema = z.enum(FORM_GROUP_SOURCES);
export type FormGroupSource = z.infer<typeof FormGroupSourceSchema>;

export const FormPermissionsGroupSchema = z.object({
  id: z.string(),
  name: z.string(),
  source: FormGroupSourceSchema,
});
export type FormPermissionsGroup = z.infer<typeof FormPermissionsGroupSchema>;

/** An active workspace member and their groups on one form. */
export const FormPermissionsMemberSchema = z.object({
  membershipId: z.string(),
  userId: z.string(),
  displayLabel: z.string().nullable(),
  email: z.string().nullable(),
  groups: z.array(FormPermissionsGroupSchema),
});
export type FormPermissionsMember = z.infer<typeof FormPermissionsMemberSchema>;

export const ListFormPermissionsResponseSchema = z.object({
  items: z.array(FormPermissionsMemberSchema),
  page: OffsetPageSchema,
  filters: z.object({ q: z.string().optional() }),
  sort: FormPermissionsSortSchema,
});
export type ListFormPermissionsResponse = z.infer<typeof ListFormPermissionsResponseSchema>;

/** The most groups a member can be given on a form in one write, and the most offered. */
export const FORM_PERMISSIONS_GROUPS_LIMIT = 500;

/**
 * A workspace group a member can be put in on the form. `changeable`: whether the caller may put
 * people in it or take them out (canChangeFormGroup).
 */
export const FormPermissionsGroupChoiceSchema = z.object({
  id: z.string(),
  name: z.string(),
  changeable: z.boolean(),
});
export type FormPermissionsGroupChoice = z.infer<typeof FormPermissionsGroupChoiceSchema>;

/** The workspace's active groups by name, up to the limit; `truncated` when there are more. */
export const ListFormPermissionsGroupsResponseSchema = z.object({
  items: z.array(FormPermissionsGroupChoiceSchema),
  truncated: z.boolean(),
});
export type ListFormPermissionsGroupsResponse = z.infer<
  typeof ListFormPermissionsGroupsResponseSchema
>;

const GroupIdsSchema = z.array(z.uuid().toLowerCase()).max(FORM_PERMISSIONS_GROUPS_LIMIT);

export const AddFormPermissionsMemberBodySchema = z.object({
  userId: z.uuid().toLowerCase(),
  groupIds: GroupIdsSchema.min(1),
});
export type AddFormPermissionsMemberBody = z.infer<typeof AddFormPermissionsMemberBodySchema>;

/** Changes to the member's groups on the form; groups not named are left as they are. */
export const PatchFormPermissionsGroupsBodySchema = z
  .object({
    add: GroupIdsSchema,
    remove: GroupIdsSchema,
  })
  .refine(
    ({ add, remove }) => {
      const removed = new Set(remove);
      return !add.some((id) => removed.has(id));
    },
    { message: 'A group cannot be both added and removed' },
  );
export type PatchFormPermissionsGroupsBody = z.infer<typeof PatchFormPermissionsGroupsBodySchema>;
