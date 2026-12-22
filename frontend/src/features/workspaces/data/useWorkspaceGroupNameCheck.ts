'use client';

import { useNameCheck, type NameCheck, type NameCheckLabels } from '@/src/shared/api/useNameCheck';
import { checkWorkspaceGroupName } from './api';

/**
 * A group's name, checked as it is typed against the workspace's other active groups. `group` is
 * the group being renamed, whose own name doesn't count against it; the name is for a
 * new group. A null workspace checks nothing, as for a system group, which can't be renamed.
 */
export function useWorkspaceGroupNameCheck(
  name: string,
  workspaceId: string | null,
  group: { id: string; name: string } | null | undefined,
  labels: NameCheckLabels,
): NameCheck {
  return useNameCheck({
    name,
    // The excluded group is part of the key: a create and a rename can get different answers for
    // the same name.
    scope: workspaceId ? ['workspace-group', workspaceId, group?.id ?? ''] : null,
    savedName: group?.name,
    check: (token, checked) =>
      checkWorkspaceGroupName(token, workspaceId!, { name: checked, excludeId: group?.id }),
    labels,
  });
}
