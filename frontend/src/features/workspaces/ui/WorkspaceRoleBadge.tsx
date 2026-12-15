'use client';

import { StatusTag, workspaceRoleToVariant } from '@/src/components/StatusTag';
import type { Dictionary } from '@/src/types/dictionary';

type WorkspaceRoleBadgeProps = {
  dict: Dictionary;
  role?: string;
  'data-testid'?: string;
};

/** A role's name, or its code with a capital for a role the dictionary does not name. */
export function workspaceRoleName(dict: Dictionary, role: string): string {
  const name = (dict.workspaces.members.roleNames as Record<string, string | undefined>)[role];
  return name ?? role.charAt(0).toUpperCase() + role.slice(1);
}

export function WorkspaceRoleBadge({
  dict,
  role,
  'data-testid': testId,
}: Readonly<WorkspaceRoleBadgeProps>) {
  return (
    <StatusTag
      label={role ? workspaceRoleName(dict, role) : ''}
      variant={workspaceRoleToVariant(role)}
      data-testid={testId}
    />
  );
}
