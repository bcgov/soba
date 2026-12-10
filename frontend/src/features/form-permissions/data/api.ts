import type { SortLocale } from '@soba/lib/sort';
import { sobaFetch } from '@/src/shared/api/sobaFetch';
import { parseJson } from '@/src/shared/api/sobaHelpers';
import { sortLocaleHeaders, sortLocaleRequest } from '@/src/shared/api/sortLocaleRequest';
import { toListRequestQuery, type ListQueryArgs } from '@/src/types/list';
import type {
  AddFormPermissionsMemberBody,
  FormPermissionsMember,
  ListFormPermissionsGroupsResponse,
  ListFormPermissionsResponse,
  PatchFormPermissionsGroupsBody,
} from '@/src/types/formPermissions';

const permissionsPath = (formId: string) =>
  `/design/forms/${encodeURIComponent(formId)}/permissions`;
const memberPath = (formId: string, membershipId: string) =>
  `${permissionsPath(formId)}/${encodeURIComponent(membershipId)}`;

/** One page of the people on the form with their groups there, searched and sorted by the server. */
export async function listFormPermissions(
  token: string,
  formId: string,
  args: ListQueryArgs,
): Promise<ListFormPermissionsResponse> {
  const response = await sobaFetch(permissionsPath(formId), {
    token,
    query: toListRequestQuery(args),
    headers: sortLocaleHeaders(args.locale),
  });
  return parseJson(response);
}

/** The workspace's groups, to choose a person's groups on the form from. */
export async function listFormPermissionsGroups(
  token: string,
  formId: string,
  locale: SortLocale,
): Promise<ListFormPermissionsGroupsResponse> {
  const response = await sobaFetch(`${permissionsPath(formId)}/groups`, {
    token,
    ...sortLocaleRequest(locale),
  });
  return parseJson(response);
}

export async function getFormPermissionsMember(
  token: string,
  formId: string,
  membershipId: string,
  locale: SortLocale,
): Promise<FormPermissionsMember> {
  const response = await sobaFetch(memberPath(formId, membershipId), {
    token,
    ...sortLocaleRequest(locale),
  });
  return parseJson(response);
}

export async function addFormPermissionsMember(
  token: string,
  formId: string,
  body: AddFormPermissionsMemberBody,
): Promise<FormPermissionsMember> {
  const response = await sobaFetch(permissionsPath(formId), {
    token,
    method: 'POST',
    json: body,
  });
  return parseJson(response);
}

export async function patchFormPermissionsGroups(
  token: string,
  formId: string,
  membershipId: string,
  body: PatchFormPermissionsGroupsBody,
): Promise<FormPermissionsMember> {
  const response = await sobaFetch(`${memberPath(formId, membershipId)}/groups`, {
    token,
    method: 'PATCH',
    json: body,
  });
  return parseJson(response);
}
