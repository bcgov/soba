import type { NextFunction, Request, Response } from 'express';
import {
  ApiErrorCodes,
  isWorkspaceManageRole,
  isWorkspacePeopleReadRole,
  type ApiErrorCode,
} from '@soba/lib';
import { ForbiddenError } from '../errors';
import { WORKSPACE_MANAGE_DENIED } from '../messages';

/**
 * Gates a route on the caller's workspace membership role. Runs after workspace resolution (needs
 * `req.coreContext`); responds 403 when `allows` refuses the role.
 */
const requireWorkspaceRole =
  (name: string, allows: (role: string | null) => boolean, refusal: string, code?: ApiErrorCode) =>
  (req: Request, _res: Response, next: NextFunction): void => {
    const context = req.coreContext;
    if (!context) {
      next(new Error(`${name} must run after workspace resolution`));
      return;
    }
    if (!allows(context.role)) {
      next(new ForbiddenError(refusal, code));
      return;
    }
    next();
  };

/** Owner or admin: workspace management. */
export const requireWorkspaceManage = requireWorkspaceRole(
  'requireWorkspaceManage',
  isWorkspaceManageRole,
  WORKSPACE_MANAGE_DENIED,
  ApiErrorCodes.workspace_manage_denied,
);

/** Owner, admin or member: reading the workspace's members and groups. */
export const requireWorkspacePeopleRead = requireWorkspaceRole(
  'requireWorkspacePeopleRead',
  isWorkspacePeopleReadRole,
  "Reading the workspace's members and groups requires an owner, admin or member role",
);
