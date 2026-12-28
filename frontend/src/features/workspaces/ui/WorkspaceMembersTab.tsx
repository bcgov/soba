'use client';

import { useMemo, useState } from 'react';
import { Button, ButtonGroup } from '@bcgov/design-system-react-components';
import {
  assignableWorkspaceRolesFor,
  canRemoveWorkspaceMember,
  WorkspaceMembershipRole,
} from '@soba/lib';
import {
  ListPageActions,
  ListPageToolbar,
  ResetFiltersButton,
} from '@/src/components/ListPageLayout';
import { DataTable, type Column } from '@/src/components/DataTable';
import { RowActionButton } from '@/src/components/RowActionButton';
import { ConfirmModal } from '@/src/components/ConfirmModal';
import { ListPageSearchField } from '@/src/components/ListPageSearchField';
import { useKeycloak } from '@/lib/hooks/useKeycloak';
import { useNotificationStore } from '@/lib/hooks/useNotificationStore';
import { apiErrorMessage } from '@/src/shared/api/dataError';
import { useCurrentUser } from '@/src/shared/api/useCurrentUser';
import { useUserSearchAllowed } from '@/src/features/user-search/data/useUserSearch';
import { WORKSPACE_MEMBERS_LIST_QUERY } from '@/src/shared/list/listQueryMemory';
import { useListQuery } from '@/src/shared/list/useListQuery';
import { useDataTable } from '@/src/shared/list/useDataTable';
import { fillTemplate } from '@/src/shared/util/stringUtils';
import type { Dictionary } from '@/src/types/dictionary';
import type { WorkspaceAccessInclude, WorkspaceAccessMember } from '@/src/types/workspaceAccess';
import { useWorkspaceAccess } from '../data/useWorkspaceAccess';
import { useWorkspaceAccessWriter } from '../data/useWorkspaceAccessWriter';
import { WorkspaceRoleBadge, workspaceRoleName } from './WorkspaceRoleBadge';
import WorkspaceMemberForm from './WorkspaceMemberForm';

export interface WorkspaceMembersTabProps {
  dict: Dictionary;
  workspaceId: string;
  /** The caller's role in the workspace. */
  actorRole: string;
}

/** What opens under the table: nothing, the add form, or the role form for one membership's id. */
type FormView = null | 'add' | { membershipId: string };

const ALL: WorkspaceAccessInclude = 'all';

/** The remove prompt, naming the workspace role the person also loses when it is more than viewer. */
function removeMessage(dict: Dictionary, member: WorkspaceAccessMember): string {
  const t = dict.workspaces.members;
  const name = member.displayLabel ?? t.unnamed;
  if (member.role === WorkspaceMembershipRole.viewer) {
    return fillTemplate(t.removeConfirmMessage, { name });
  }
  return fillTemplate(t.removeConfirmRoleMessage, {
    name,
    role: workspaceRoleName(dict, member.role),
  });
}

/**
 * A workspace's Workspace Permissions tab: everyone in the workspace with their workspace role.
 * Groups, and so what anyone can do on forms, are under Form Permissions.
 */
export function WorkspaceMembersTab({
  dict,
  workspaceId,
  actorRole,
}: Readonly<WorkspaceMembersTabProps>) {
  const t = dict.workspaces.members;
  const { token } = useKeycloak();
  const { addNotification } = useNotificationStore();
  const { data: currentUser } = useCurrentUser();
  const searchAllowed = useUserSearchAllowed();

  const query = useListQuery(WORKSPACE_MEMBERS_LIST_QUERY);
  const membersResult = useWorkspaceAccess(workspaceId, {
    offset: query.offset,
    limit: query.pageSize,
    sort: query.sort,
    q: query.q,
    include: ALL,
  });
  const { table } = useDataTable(query, membersResult, t.loadError);
  const writer = useWorkspaceAccessWriter(workspaceId);

  const [formView, setFormView] = useState<FormView>(null);
  const [pendingRemove, setPendingRemove] = useState<WorkspaceAccessMember | null>(null);
  const [isRemoving, setIsRemoving] = useState(false);

  const confirmRemove = async () => {
    if (!token || !pendingRemove) return;
    setIsRemoving(true);
    try {
      await writer.remove(token, pendingRemove.membershipId);
      addNotification({ text: t.removeSuccess, type: 'success' });
      // Close the role form only if it was for the person just removed; another open form, such as
      // a half-filled add, is left as it was.
      const removedId = pendingRemove.membershipId;
      setFormView((view) =>
        view && view !== 'add' && view.membershipId === removedId ? null : view,
      );
      setPendingRemove(null);
    } catch (err: unknown) {
      addNotification({
        text: apiErrorMessage(err, dict.apiErrors) ?? t.removeError,
        type: 'error',
        consoleError: err,
      });
    } finally {
      setIsRemoving(false);
    }
  };

  const actorId = currentUser?.actor?.id;
  const columns: Column<WorkspaceAccessMember>[] = useMemo(
    () => [
      {
        key: 'name',
        label: t.columns.name,
        width: '30%',
        sortField: 'displayLabel',
        render: (member) => (
          <span data-testid={`ws-member-name-${member.membershipId}`}>
            {member.displayLabel ?? t.unnamed}
          </span>
        ),
      },
      {
        key: 'email',
        label: t.columns.email,
        width: '30%',
        render: (member) => member.email ?? '',
      },
      {
        key: 'role',
        label: t.columns.role,
        render: (member) => (
          <WorkspaceRoleBadge
            dict={dict}
            role={member.role}
            data-testid={`ws-member-role-${member.membershipId}`}
          />
        ),
      },
      {
        key: 'actions',
        label: t.columns.actions,
        width: '20%',
        align: 'start',
        render: (member) => {
          // The caller is unknown until the profile loads.
          if (!actorId) return null;
          const name = member.displayLabel ?? t.unnamed;
          const facts = { actor: { userId: actorId, role: actorRole }, member };
          const canChange = assignableWorkspaceRolesFor(facts).some((code) => code !== member.role);
          const canRemove = canRemoveWorkspaceMember(facts);
          return (
            <ButtonGroup ariaLabel={t.columns.actions}>
              {canChange && (
                <RowActionButton
                  onPress={() => setFormView({ membershipId: member.membershipId })}
                  aria-label={`${t.changeRole}: ${name}`}
                  data-testid={`ws-member-change-role-button-${member.membershipId}`}
                >
                  {t.changeRole}
                </RowActionButton>
              )}
              {canRemove && (
                <RowActionButton
                  onPress={() => setPendingRemove(member)}
                  aria-label={`${t.removeMember}: ${name}`}
                  data-testid={`ws-member-remove-button-${member.membershipId}`}
                >
                  {t.removeMember}
                </RowActionButton>
              )}
            </ButtonGroup>
          );
        },
      },
    ],
    [t, dict, actorId, actorRole],
  );

  const editingId = formView && formView !== 'add' ? formView.membershipId : undefined;

  return (
    <div className="d-block w-100" data-testid="workspace-members">
      <ListPageToolbar>
        <ListPageSearchField
          value={query.searchInput}
          onChange={query.setSearchInput}
          onSubmit={query.commitSearch}
          testIdPrefix="ws-members"
        />
        <ResetFiltersButton onPress={query.clear} testId="ws-members-clear-filters" />
        {searchAllowed && (
          <ListPageActions>
            <Button
              variant="primary"
              data-testid="ws-members-add-button"
              onPress={() => setFormView((view) => (view === 'add' ? null : 'add'))}
            >
              {t.addMember}
            </Button>
          </ListPageActions>
        )}
      </ListPageToolbar>

      <DataTable<WorkspaceAccessMember>
        {...table}
        columns={columns}
        emptyMessage={query.q ? t.noMatches : t.empty}
        loadingMessage={dict.general.loading}
        itemName="items"
        keyExtractor={(member) => member.membershipId}
      />

      {formView && (
        <WorkspaceMemberForm
          key={editingId ?? 'add'}
          dict={dict}
          workspaceId={workspaceId}
          membershipId={editingId}
          actorId={actorId}
          actorRole={actorRole}
          onDone={() => setFormView(null)}
        />
      )}

      {pendingRemove && (
        <ConfirmModal
          show
          title={t.removeConfirmTitle}
          message={removeMessage(dict, pendingRemove)}
          confirmLabel={t.removeMember}
          onConfirm={() => void confirmRemove()}
          onCancel={() => {
            if (!isRemoving) setPendingRemove(null);
          }}
          pending={isRemoving}
        />
      )}
    </div>
  );
}

export default WorkspaceMembersTab;
