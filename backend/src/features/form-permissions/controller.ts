import type { Request, Response } from 'express';
import type { z } from 'zod';
import { withSortLocale } from '../../core/middleware/sortLocale';
import { formPermissionsService, type FormPermissionsContext } from './service';
import type {
  AddFormPermissionsMemberBodySchema,
  FormPermissionsMemberParamsSchema,
  ListFormPermissionsQuery,
  SetFormPermissionsGroupsBodySchema,
} from './schema';

type MemberParams = z.infer<typeof FormPermissionsMemberParamsSchema>;
type AddBody = z.infer<typeof AddFormPermissionsMemberBodySchema>;
type SetGroupsBody = z.infer<typeof SetFormPermissionsGroupsBodySchema>;

/** The form comes from the resolved context, never from the request. */
const contextOf = (req: Request): FormPermissionsContext => {
  const ctx = withSortLocale(req);
  return {
    workspaceId: ctx.workspaceId,
    formId: ctx.formId!,
    actorId: ctx.actorId,
    actorDisplayLabel: ctx.actorDisplayLabel,
    locale: ctx.locale,
  };
};

export const listFormPermissionsHandler = async (req: Request, res: Response): Promise<void> => {
  // Named fields only: the raw query is merged into the parsed one.
  const query = req.query as unknown as ListFormPermissionsQuery;
  res.json(
    await formPermissionsService.list(contextOf(req), {
      offset: query.offset,
      limit: query.limit,
      sort: query.sort,
      q: query.q,
    }),
  );
};

export const listFormPermissionsGroupsHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  res.json(await formPermissionsService.groups(contextOf(req)));
};

export const getFormPermissionsMemberHandler = async (
  req: Request<MemberParams>,
  res: Response,
): Promise<void> => {
  res.json(await formPermissionsService.get(contextOf(req), req.params.membershipId));
};

export const addFormPermissionsMemberHandler = async (
  req: Request<unknown, unknown, AddBody>,
  res: Response,
): Promise<void> => {
  const member = await formPermissionsService.add(contextOf(req as Request), req.body);
  res.status(201).json(member);
};

export const setFormPermissionsGroupsHandler = async (
  req: Request<MemberParams, unknown, SetGroupsBody>,
  res: Response,
): Promise<void> => {
  res.json(
    await formPermissionsService.setGroups(
      contextOf(req),
      req.params.membershipId,
      req.body.groupIds,
    ),
  );
};
