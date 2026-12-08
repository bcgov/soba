import { FORM_PERMISSIONS_GROUPS_LIMIT, type SortLocale } from '@soba/lib';
import { NotFoundError } from '../../core/errors';
import { MEMBER_NOT_FOUND } from '../../core/messages';
import {
  addFormMember,
  getFormPermissionsMember,
  listFormGroupChoices,
  listFormPermissions,
  patchFormMemberGroups,
  type FormPermissionsRow,
  type FormPermissionsSort,
} from '../../core/db/repos/formPermissionsRepo';

/** The resolved form and caller. */
export interface FormPermissionsContext {
  workspaceId: string;
  formId: string;
  actorId: string;
  actorDisplayLabel: string | null;
  locale: SortLocale;
}

const refOf = (ctx: FormPermissionsContext) => ({
  workspaceId: ctx.workspaceId,
  formId: ctx.formId,
});

async function loadMember(
  ctx: FormPermissionsContext,
  membershipId: string,
): Promise<FormPermissionsRow> {
  const member = await getFormPermissionsMember(refOf(ctx), membershipId, ctx.locale);
  if (!member) {
    throw new NotFoundError(MEMBER_NOT_FOUND);
  }
  return member;
}

export const formPermissionsService = {
  async list(
    ctx: FormPermissionsContext,
    query: { offset: number; limit: number; sort: FormPermissionsSort; q?: string },
  ) {
    const { items, total } = await listFormPermissions({
      ...refOf(ctx),
      offset: query.offset,
      limit: query.limit,
      sort: query.sort,
      locale: ctx.locale,
      q: query.q,
    });
    return {
      items,
      page: { offset: query.offset, limit: query.limit, total },
      filters: { q: query.q },
      sort: query.sort,
    };
  },

  groups(ctx: FormPermissionsContext) {
    return listFormGroupChoices(ctx.workspaceId, FORM_PERMISSIONS_GROUPS_LIMIT, ctx.locale);
  },

  get(ctx: FormPermissionsContext, membershipId: string) {
    return loadMember(ctx, membershipId);
  },

  async add(ctx: FormPermissionsContext, input: { userId: string; groupIds: string[] }) {
    const membershipId = await addFormMember({
      ...refOf(ctx),
      userId: input.userId,
      groupIds: input.groupIds,
      actorId: ctx.actorId,
      displayLabel: ctx.actorDisplayLabel,
    });
    return loadMember(ctx, membershipId);
  },

  async patchGroups(
    ctx: FormPermissionsContext,
    membershipId: string,
    changes: { add: string[]; remove: string[] },
  ) {
    await patchFormMemberGroups({
      ...refOf(ctx),
      membershipId,
      add: changes.add,
      remove: changes.remove,
      displayLabel: ctx.actorDisplayLabel,
    });
    return loadMember(ctx, membershipId);
  },
};
