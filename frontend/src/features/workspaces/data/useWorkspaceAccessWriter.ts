'use client';

import { useCallback } from 'react';
import { useSWRConfig } from 'swr';
import type { WriteOutcome } from '@/src/shared/api/dataContracts';
import type {
  AddWorkspaceAccessBody,
  AssignableWorkspaceRole,
  WorkspaceAccessMember,
} from '@/src/types/workspaceAccess';
import {
  addWorkspaceAccess,
  removeWorkspaceAccess,
  setWorkspaceAccessGroups,
  setWorkspaceAccessRole,
} from './accessApi';
import { WORKSPACE_ACCESS_KEY } from './useWorkspaceAccess';
import { WORKSPACE_GROUPS_KEY } from './useWorkspaceGroups';

/** How a write leaves the lists. */
export interface AccessWriteOptions {
  /**
   * False leaves the lists as they are, for a caller making several writes in a row: it calls
   * `refresh` once after the last. Default true.
   */
  refresh?: boolean;
}

/**
 * Add, regroup, change the role of or remove the workspace's members. Each write re-reads the
 * access list and the groups list, whose rows carry their members, unless told to leave that to the
 * caller.
 */
export function useWorkspaceAccessWriter(workspaceId: string) {
  const { mutate } = useSWRConfig();
  const refresh = useCallback(
    () =>
      mutate(
        (key) =>
          Array.isArray(key) &&
          (key[0] === WORKSPACE_ACCESS_KEY || key[0] === WORKSPACE_GROUPS_KEY) &&
          key[1] === workspaceId,
      ),
    [mutate, workspaceId],
  );

  const add = useCallback(
    async (
      token: string,
      body: AddWorkspaceAccessBody,
      options: AccessWriteOptions = {},
    ): Promise<WriteOutcome<WorkspaceAccessMember>> => {
      const member = await addWorkspaceAccess(token, workspaceId, body);
      if (options.refresh !== false) await refresh();
      return { status: 'applied', value: member };
    },
    [workspaceId, refresh],
  );

  const setGroups = useCallback(
    async (
      token: string,
      membershipId: string,
      groupIds: string[],
      options: AccessWriteOptions = {},
    ): Promise<WriteOutcome<void>> => {
      await setWorkspaceAccessGroups(token, workspaceId, membershipId, groupIds);
      if (options.refresh !== false) await refresh();
      return { status: 'applied', value: undefined };
    },
    [workspaceId, refresh],
  );

  const setRole = useCallback(
    async (
      token: string,
      membershipId: string,
      role: AssignableWorkspaceRole,
      options: AccessWriteOptions = {},
    ): Promise<WriteOutcome<void>> => {
      await setWorkspaceAccessRole(token, workspaceId, membershipId, role);
      if (options.refresh !== false) await refresh();
      return { status: 'applied', value: undefined };
    },
    [workspaceId, refresh],
  );

  const remove = useCallback(
    async (token: string, membershipId: string): Promise<WriteOutcome<void>> => {
      await removeWorkspaceAccess(token, workspaceId, membershipId);
      await refresh();
      return { status: 'applied', value: undefined };
    },
    [workspaceId, refresh],
  );

  return { add, setGroups, setRole, remove, refresh };
}
