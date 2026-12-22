'use client';

import { useNameCheck, type NameCheck, type NameCheckLabels } from '@/src/shared/api/useNameCheck';
import { checkWorkspaceRoleName } from './api';

/**
 * A role's name, checked as it is typed against the workspace's other active roles and the fixed
 * roles. `role` is the role being renamed, whose own name doesn't count against it;, the
 * name is for a new role. A null workspace checks nothing, as for a fixed role, which can't be
 * renamed.
 */
export function useWorkspaceRoleNameCheck(
  name: string,
  workspaceId: string | null,
  role: { roleCode: string; name: string } | null | undefined,
  labels: NameCheckLabels,
): NameCheck {
  return useNameCheck({
    name,
    // The excluded role is part of the key: a create and a rename can get different answers for
    // the same name.
    scope: workspaceId ? ['workspace-role', workspaceId, role?.roleCode ?? ''] : null,
    savedName: role?.name,
    check: (token, checked) =>
      checkWorkspaceRoleName(token, workspaceId!, { name: checked, excludeCode: role?.roleCode }),
    labels,
  });
}
