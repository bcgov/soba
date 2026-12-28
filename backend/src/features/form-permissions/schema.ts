import { extendZodWithOpenApi, type OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import {
  AddFormPermissionsMemberBodySchema as LibAddBodySchema,
  FORM_PERMISSIONS_GROUPS_LIMIT,
  FormPermissionsMemberSchema as LibMemberSchema,
  FormPermissionsSortSchema as LibSortSchema,
  ListFormPermissionsGroupsResponseSchema as LibGroupsResponseSchema,
  ListFormPermissionsResponseSchema as LibListResponseSchema,
  PatchFormPermissionsGroupsBodySchema as LibPatchGroupsBodySchema,
} from '@soba/lib';
import { FORM_ADMIN_REQUIRED, GUARDED_GROUP_DENIED, MEMBER_INACTIVE } from '../../core/messages';
import {
  offsetQueryFields,
  rejectedCursorField,
  searchQueryField,
  OffsetPageSchema,
  OFFSET_DRIFT_NOTE,
  SortLocaleQuerySchema,
  sortLocaleQueryField,
} from '../../core/api/shared/offsetPagination';

extendZodWithOpenApi(z);

export const FormPermissionsParamsSchema = z
  .object({ id: z.string().min(1) })
  .openapi('FormPermissions_Params');

export const FormPermissionsMemberParamsSchema = z
  .object({ id: z.string().min(1), membershipId: z.uuid() })
  .openapi('FormPermissions_MemberParams');

export const AddFormPermissionsMemberBodySchema =
  LibAddBodySchema.clone().openapi('FormPermissions_AddBody');

export const PatchFormPermissionsGroupsBodySchema = LibPatchGroupsBodySchema.clone().openapi(
  'FormPermissions_PatchGroupsBody',
);

export const FormPermissionsMemberSchema =
  LibMemberSchema.clone().openapi('FormPermissions_Member');

const FormPermissionsSortSchema = LibSortSchema.clone().openapi('FormPermissions_Sort');

export const ListFormPermissionsQuerySchema = z
  .object({
    ...offsetQueryFields,
    cursor: rejectedCursorField,
    q: searchQueryField.openapi({
      description:
        "Matches anywhere in the member's display label or email, the name of a group they are in or taken out of on the form, or a permission code or role name of a group they are in on the form.",
    }),
    sort: FormPermissionsSortSchema.default('displayLabel:asc'),
    locale: sortLocaleQueryField,
  })
  .openapi('FormPermissions_ListQuery');
export type ListFormPermissionsQuery = z.infer<typeof ListFormPermissionsQuerySchema>;

const ListFormPermissionsResponseSchema = LibListResponseSchema.extend({
  items: z.array(FormPermissionsMemberSchema),
  page: OffsetPageSchema,
  sort: FormPermissionsSortSchema,
}).openapi('FormPermissions_ListResponse');

const ListFormPermissionsGroupsResponseSchema = LibGroupsResponseSchema.clone().openapi(
  'FormPermissions_GroupsResponse',
);

const TAG = 'design.form-permissions';
const MEMBERS_PATH = '/design/forms/{id}/permissions';
const GROUPS_PATH = '/design/forms/{id}/permissions/groups';
const MEMBER_PATH = '/design/forms/{id}/permissions/{membershipId}';
const MEMBER_GROUPS_PATH = '/design/forms/{id}/permissions/{membershipId}/groups';

const ERR_TEAM_UPDATE = 'Requires team_update on the form, which its administrators hold';
const ERR_GUARDED = `${ERR_TEAM_UPDATE}. ${GUARDED_GROUP_DENIED}`;
const ERR_FORM_NOT_FOUND = 'Form not found';
const ERR_MEMBER_NOT_FOUND = 'Form or active workspace member not found';
const ERR_INVALID_GROUPS = 'Invalid body, or a group that is not active in the workspace';

const jsonBody = (schema: z.ZodTypeAny) => ({
  content: { 'application/json': { schema } },
});

const jsonResponse = (description: string, schema: z.ZodTypeAny) => ({
  description,
  content: { 'application/json': { schema } },
});

/** Who is in which workspace group on one form, and the form's own changes to that. */
export const registerFormPermissionsOpenApi = (registry: OpenAPIRegistry): void => {
  const security = [{ bearerAuth: [] }];

  registry.registerPath({
    method: 'get',
    path: MEMBERS_PATH,
    tags: [TAG],
    security,
    description: `List the workspace members with a place in a group on the form, with each group's source: the workspace, added by the form, or removed by the form. ${OFFSET_DRIFT_NOTE}`,
    request: { query: ListFormPermissionsQuerySchema, params: FormPermissionsParamsSchema },
    responses: {
      200: jsonResponse('A page of members with their groups', ListFormPermissionsResponseSchema),
      400: { description: 'Invalid query' },
      403: { description: ERR_TEAM_UPDATE },
      404: { description: ERR_FORM_NOT_FOUND },
    },
  });

  registry.registerPath({
    method: 'get',
    path: GROUPS_PATH,
    tags: [TAG],
    security,
    description: `The workspace's active groups by name, to choose a member's groups on the form from: the first ${FORM_PERMISSIONS_GROUPS_LIMIT}, and whether there are more. Each says whether the caller may put people in it or take them out: only a form administrator changes a group that grants every permission or team_update.`,
    request: { query: SortLocaleQuerySchema, params: FormPermissionsParamsSchema },
    responses: {
      200: jsonResponse('The groups', ListFormPermissionsGroupsResponseSchema),
      403: { description: ERR_TEAM_UPDATE },
      404: { description: ERR_FORM_NOT_FOUND },
    },
  });

  registry.registerPath({
    method: 'get',
    path: MEMBER_PATH,
    tags: [TAG],
    security,
    request: { query: SortLocaleQuerySchema, params: FormPermissionsMemberParamsSchema },
    responses: {
      200: jsonResponse('The member with their groups on the form', FormPermissionsMemberSchema),
      403: { description: ERR_TEAM_UPDATE },
      404: { description: ERR_MEMBER_NOT_FOUND },
    },
  });

  registry.registerPath({
    method: 'post',
    path: MEMBERS_PATH,
    tags: [TAG],
    security,
    description:
      'Put a user in the groups given on this form only, keeping the groups they already have there. A user who has no workspace membership joins the workspace as a viewer in no group; an inactive workspace membership is refused.',
    request: {
      query: SortLocaleQuerySchema,
      params: FormPermissionsParamsSchema,
      body: jsonBody(AddFormPermissionsMemberBodySchema),
    },
    responses: {
      201: jsonResponse('Member added to the groups', FormPermissionsMemberSchema),
      400: { description: `${ERR_INVALID_GROUPS}, or a user that cannot be added` },
      403: { description: ERR_GUARDED },
      404: { description: ERR_FORM_NOT_FOUND },
      409: { description: MEMBER_INACTIVE },
    },
  });

  registry.registerPath({
    method: 'patch',
    path: MEMBER_GROUPS_PATH,
    tags: [TAG],
    security,
    description:
      'Add or remove groups for the member on this form only. Groups not named in `add` or `remove` are left as they are. Workspace groups are not changed.',
    request: {
      query: SortLocaleQuerySchema,
      params: FormPermissionsMemberParamsSchema,
      body: jsonBody(PatchFormPermissionsGroupsBodySchema),
    },
    responses: {
      200: jsonResponse('The member with their groups on the form', FormPermissionsMemberSchema),
      400: { description: ERR_INVALID_GROUPS },
      403: { description: ERR_GUARDED },
      404: { description: ERR_MEMBER_NOT_FOUND },
      409: { description: FORM_ADMIN_REQUIRED },
    },
  });
};
