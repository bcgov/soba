'use client';

import { useEffect, useId } from 'react';
import { useSWRConfig } from 'swr';
import { useAuthedSWR } from '@/src/shared/api/useAuthedSWR';
import { classifyDataError } from '@/src/shared/api/dataError';
import { useSortLocale } from '@/src/shared/list/useSortLocale';
import { getWorkspaceAccess } from './accessApi';

// Each form reads its own copy: open forms on both tabs may edit the same member.
const memberKey = (workspaceId: string, membershipId: string, locale: string, readId: string) =>
  ['workspace-access-member', workspaceId, membershipId, locale, readId] as const;

/** One member, read to seed the edit form. Null `membershipId` reads nothing (the add form). */
export function useWorkspaceAccessMember(workspaceId: string, membershipId: string | null) {
  const locale = useSortLocale();
  const readId = useId();
  const { data, isLoading, error } = useAuthedSWR(
    membershipId ? memberKey(workspaceId, membershipId, locale, readId) : null,
    (token) => getWorkspaceAccess(token, workspaceId, membershipId as string, locale),
  );

  const { mutate } = useSWRConfig();
  useEffect(() => {
    if (!membershipId) return;
    return () => {
      // A closed form's copy is never read again.
      mutate(memberKey(workspaceId, membershipId, locale, readId), undefined).catch(
        () => undefined,
      );
    };
  }, [workspaceId, membershipId, locale, readId, mutate]);

  return { member: data ?? null, isLoading, error: error ? classifyDataError(error) : null };
}
