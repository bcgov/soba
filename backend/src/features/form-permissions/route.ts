import express from 'express';
import { asyncHandler } from '../../core/api/shared/asyncHandler';
import { SortLocaleQuerySchema } from '../../core/api/shared/offsetPagination';
import { validateRequest } from '../../core/api/shared/validation';
import { Permissions } from '../../core/db/codes';
import { requireFormPermissions } from '../../core/middleware/requireFormPermissions';
import { sortLocale } from '../../core/middleware/sortLocale';
import { workspaceFromResource } from '../../core/middleware/workspaceContext';
import {
  addFormPermissionsMemberHandler,
  getFormPermissionsMemberHandler,
  listFormPermissionsGroupsHandler,
  listFormPermissionsHandler,
  patchFormPermissionsGroupsHandler,
} from './controller';
import {
  AddFormPermissionsMemberBodySchema,
  FormPermissionsMemberParamsSchema,
  FormPermissionsParamsSchema,
  ListFormPermissionsQuerySchema,
  PatchFormPermissionsGroupsBodySchema,
} from './schema';

/**
 * Mounted at /forms/:id/permissions on the design surface. Every route resolves the form and needs
 * team_update on it, which its administrators hold through `*`. Only they change a group that
 * grants either (formPermissionsRepo).
 */
const router = express.Router({ mergeParams: true });

const gates = [
  sortLocale,
  workspaceFromResource({ kind: 'form', idFrom: 'paramsId' }),
  requireFormPermissions([Permissions.team_update]),
];

router.get(
  '/',
  validateRequest({ params: FormPermissionsParamsSchema, query: ListFormPermissionsQuerySchema }),
  ...gates,
  asyncHandler(listFormPermissionsHandler),
);
router.post(
  '/',
  validateRequest({
    params: FormPermissionsParamsSchema,
    query: SortLocaleQuerySchema,
    body: AddFormPermissionsMemberBodySchema,
  }),
  ...gates,
  asyncHandler(addFormPermissionsMemberHandler),
);
// Before /:membershipId, which would take "groups" as an id.
router.get(
  '/groups',
  validateRequest({ params: FormPermissionsParamsSchema, query: SortLocaleQuerySchema }),
  ...gates,
  asyncHandler(listFormPermissionsGroupsHandler),
);
router.get(
  '/:membershipId',
  validateRequest({ params: FormPermissionsMemberParamsSchema, query: SortLocaleQuerySchema }),
  ...gates,
  asyncHandler(getFormPermissionsMemberHandler),
);
router.patch(
  '/:membershipId/groups',
  validateRequest({
    params: FormPermissionsMemberParamsSchema,
    query: SortLocaleQuerySchema,
    body: PatchFormPermissionsGroupsBodySchema,
  }),
  ...gates,
  asyncHandler(patchFormPermissionsGroupsHandler),
);

export { router as formPermissionsRouter };
