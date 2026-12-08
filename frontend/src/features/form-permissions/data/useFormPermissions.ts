'use client';

import { useCallback, useEffect, useMemo } from 'react';
import { useSWRConfig } from 'swr';
import { useAuthedSWR } from '@/src/shared/api/useAuthedSWR';
import { listReadConfig } from '@/src/shared/api/swrConfig';
import { classifyDataError } from '@/src/shared/api/dataError';
import type { ListResult, WriteOutcome } from '@/src/shared/api/dataContracts';
import { useSortLocale } from '@/src/shared/list/useSortLocale';
import type { ListQueryArgs } from '@/src/types/list';
import type {
  FormPermissionsMember,
  PatchFormPermissionsGroupsBody,
} from '@/src/types/formPermissions';
import {
  addFormPermissionsMember,
  getFormPermissionsMember,
  listFormPermissions,
  listFormPermissionsGroups,
  patchFormPermissionsGroups,
} from './api';

/** Every permissions-list key for the form starts with this, so a write can re-read them all. */
export const FORM_PERMISSIONS_KEY = 'form-permissions';

const memberKey = (formId: string, membershipId: string, locale: string) =>
  ['form-permissions-member', formId, membershipId, locale] as const;

/** One page of the people on the form with their groups there. */
export function useFormPermissions(
  formId: string,
  query: ListQueryArgs,
): ListResult<FormPermissionsMember> {
  const locale = useSortLocale();
  const { data, isLoading, isValidating, error, mutate } = useAuthedSWR(
    [FORM_PERMISSIONS_KEY, formId, query.offset, query.limit, query.sort, query.q ?? '', locale],
    (token) => listFormPermissions(token, formId, { ...query, locale }),
    listReadConfig,
  );

  const rows = useMemo(() => (Array.isArray(data?.items) ? data.items : []), [data]);
  const refresh = useCallback(async () => {
    await mutate();
  }, [mutate]);

  return {
    rows,
    total: data?.page?.total,
    isLoading,
    isRefreshing: isValidating && data !== undefined,
    error: error ? classifyDataError(error) : null,
    refresh,
  };
}

/** The workspace's groups, to choose from. */
export function useFormPermissionsGroups(formId: string) {
  const locale = useSortLocale();
  const { data, error } = useAuthedSWR(['form-permissions-groups', formId, locale], (token) =>
    listFormPermissionsGroups(token, formId, locale),
  );
  return {
    groups: data?.items,
    truncated: data?.truncated ?? false,
    error: error ? classifyDataError(error) : null,
  };
}

/** One person, read to seed the edit form. Null `membershipId` reads nothing (the add form). */
export function useFormPermissionsMember(formId: string, membershipId: string | null) {
  const locale = useSortLocale();
  const { data, isLoading, error } = useAuthedSWR(
    membershipId ? memberKey(formId, membershipId, locale) : null,
    (token) => getFormPermissionsMember(token, formId, membershipId as string, locale),
  );

  const { mutate } = useSWRConfig();
  useEffect(() => {
    if (!membershipId) return;
    return () => {
      // Clears the record and SWR's request marker, so the next mount reads it again.
      mutate(memberKey(formId, membershipId, locale), undefined).catch(() => undefined);
    };
  }, [formId, membershipId, locale, mutate]);

  return { member: data ?? null, isLoading, error: error ? classifyDataError(error) : null };
}

/** How a write leaves the permissions list. */
export interface FormPermissionsWriteOptions {
  /**
   * False leaves the list as it is, for a caller making several writes in a row: it calls
   * `refresh` once after the last. Default true.
   */
  refresh?: boolean;
}

/** Add a person to groups on the form, or change their groups there. */
export function useFormPermissionsWriter(formId: string) {
  const { mutate } = useSWRConfig();
  const refresh = useCallback(
    () =>
      mutate((key) => Array.isArray(key) && key[0] === FORM_PERMISSIONS_KEY && key[1] === formId),
    [mutate, formId],
  );

  const add = useCallback(
    async (
      token: string,
      userId: string,
      groupIds: string[],
      options: FormPermissionsWriteOptions = {},
    ): Promise<WriteOutcome<FormPermissionsMember>> => {
      const member = await addFormPermissionsMember(token, formId, { userId, groupIds });
      if (options.refresh !== false) await refresh();
      return { status: 'applied', value: member };
    },
    [formId, refresh],
  );

  const patchGroups = useCallback(
    async (
      token: string,
      membershipId: string,
      body: PatchFormPermissionsGroupsBody,
      options: FormPermissionsWriteOptions = {},
    ): Promise<WriteOutcome<void>> => {
      await patchFormPermissionsGroups(token, formId, membershipId, body);
      if (options.refresh !== false) await refresh();
      return { status: 'applied', value: undefined };
    },
    [formId, refresh],
  );

  return { add, patchGroups, refresh };
}
