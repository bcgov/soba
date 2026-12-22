'use client';

import { useEffect, useId, useMemo } from 'react';
import { useSWRConfig } from 'swr';
import { useAuthedSWR } from '@/src/shared/api/useAuthedSWR';
import type { DataError } from '@/src/shared/api/dataContracts';
import { classifyDataError } from '@/src/shared/api/dataError';
import { useSortLocale } from '@/src/shared/list/useSortLocale';
import { MAX_PEOPLE_PER_ADD } from '@/src/features/user-search/data/usePickedPeople';
import type { UserSearchUser } from '@/src/types/userSearch';
import type { WorkspaceAccessMember } from '@/src/types/workspaceAccess';
import { listWorkspaceAccess } from './accessApi';
import { WORKSPACE_ACCESS_KEY } from './useWorkspaceAccess';

export interface PickedMembers {
  /** The picked people already active in the workspace, as read. */
  existing: WorkspaceAccessMember[];
  /** The picked people not in it. Until the check is done, everyone picked. */
  newPeople: UserSearchUser[];
  /** The member, when they are the only person picked. */
  found: WorkspaceAccessMember | null;
  /** Whether the latest read of the check is done without error; until it is, nothing is saved. */
  checked: boolean;
  error: DataError | null;
}

// Each form reads its own copy: open forms on both tabs may pick the same people.
const pickedKey = (workspaceId: string, userIds: string, locale: string, readId: string) =>
  [WORKSPACE_ACCESS_KEY, workspaceId, 'picked', userIds, locale, readId] as const;

/**
 * Which picked people are already active members of the workspace, read again whenever the picks
 * change. Someone who has never signed in has no user, so cannot be a member. Past
 * MAX_PEOPLE_PER_ADD nothing is read, since nothing can be saved.
 */
export function usePickedMembers(
  workspaceId: string,
  picked: readonly UserSearchUser[],
): PickedMembers {
  const locale = useSortLocale();
  const readId = useId();
  const userIds = [
    ...new Set(picked.flatMap((person) => (person.sobaUserId ? [person.sobaUserId] : []))),
  ].sort((a, b) => a.localeCompare(b));
  const idsKey = userIds.join(',');
  const reads = userIds.length > 0 && picked.length <= MAX_PEOPLE_PER_ADD;
  // Under the access-list key, so a write's refresh reads it again too.
  const { data, error } = useAuthedSWR(
    reads ? pickedKey(workspaceId, idsKey, locale, readId) : null,
    (token) =>
      listWorkspaceAccess(token, workspaceId, {
        offset: 0,
        limit: MAX_PEOPLE_PER_ADD,
        sort: 'displayLabel:asc',
        include: 'all',
        userIds,
        locale,
      }),
  );

  const { mutate } = useSWRConfig();
  useEffect(() => {
    if (!reads) return;
    return () => {
      // A write refreshes only the picks shown, so picking the same people again must read them
      // again rather than start from a stale copy.
      mutate(pickedKey(workspaceId, idsKey, locale, readId), undefined).catch(() => undefined);
    };
  }, [reads, workspaceId, idsKey, locale, readId, mutate]);

  const byUserId = useMemo(
    () => new Map((data?.items ?? []).map((member) => [member.userId, member])),
    [data],
  );
  const memberOf = (person: UserSearchUser) =>
    person.sobaUserId ? (byUserId.get(person.sobaUserId) ?? null) : null;
  const existing = picked.flatMap((person) => memberOf(person) ?? []);

  return {
    existing,
    newPeople: picked.filter((person) => !memberOf(person)),
    found: picked.length === 1 ? (existing[0] ?? null) : null,
    checked: !reads || (data !== undefined && !error),
    error: reads && error ? classifyDataError(error) : null,
  };
}
