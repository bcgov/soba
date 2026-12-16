'use client';

import { useState, type Key } from 'react';
import { Button, Form, Select } from '@bcgov/design-system-react-components';
import {
  ASSIGNABLE_WORKSPACE_ROLES,
  assignableWorkspaceRolesFor,
  WORKSPACE_MEMBERSHIP_ROLES,
  WorkspaceMembershipRole,
  type AssignableWorkspaceRole,
} from '@soba/lib';
import { CenteredProgress } from '@/app/ui/base/CenteredProgress';
import { SecondaryText } from '@/src/components/SecondaryText';
import { useKeycloak } from '@/lib/hooks/useKeycloak';
import { useNotificationStore } from '@/lib/hooks/useNotificationStore';
import { apiErrorMessage, messageForDataError } from '@/src/shared/api/dataError';
import { useAuthErrorDefaults } from '@/src/shared/api/useDataErrorNotice';
import { usePickedPeople } from '@/src/features/user-search/data/usePickedPeople';
import { NotSignedInAlerts } from '@/src/features/user-search/ui/NotSignedInAlerts';
import { UserSearchPicker } from '@/src/features/user-search/ui/UserSearchPicker';
import { fillTemplate } from '@/src/shared/util/stringUtils';
import type { Dictionary } from '@/src/types/dictionary';
import type { UserSearchScope } from '@/src/types/userSearch';
import type { WorkspaceAccessMember } from '@/src/types/workspaceAccess';
import { usePickedMembers } from '../data/usePickedMembers';
import { useWorkspaceAccessMember } from '../data/useWorkspaceAccessMember';
import { useWorkspaceAccessWriter } from '../data/useWorkspaceAccessWriter';
import { PickedMembersAlerts } from './PickedMembersAlerts';
import { TabFormSection, TabFormUnavailable } from './TabForm';
import { workspaceRoleName } from './WorkspaceRoleBadge';
import styles from './WorkspaceForm.module.css';

export interface WorkspaceMemberFormProps {
  dict: Dictionary;
  workspaceId: string;
  /** The member whose role to change. Left out, the form finds people to add. */
  membershipId?: string;
  /** The caller, unknown until the profile loads. */
  actorId?: string;
  /** The caller's role in the workspace. */
  actorRole: string;
  onDone: () => void;
}

/**
 * Add people to the workspace with a workspace role and in no group, or change a member's role. A
 * change reads the member on their own rather than taking the list's row, so it starts from the
 * role they hold now. Picking someone already in the workspace changes their role instead when
 * they are the only one picked; with others, they keep their role.
 */
export function WorkspaceMemberForm({
  dict,
  workspaceId,
  membershipId,
  actorId,
  actorRole,
  onDone,
}: Readonly<WorkspaceMemberFormProps>) {
  const t = dict.workspaces.members;
  const authDefaults = useAuthErrorDefaults();
  const record = useWorkspaceAccessMember(workspaceId, membershipId ?? null);

  let content: React.ReactNode;
  if (record.error) {
    content = (
      <TabFormUnavailable
        message={messageForDataError(record.error, { ...authDefaults, failed: t.memberLoadError })}
        testId="ws-member-load-error"
        cancelLabel={t.cancel}
        cancelTestId="ws-member-cancel-button"
        onCancel={onDone}
      />
    );
  } else if (membershipId && !record.member) {
    // Also covers a read still waiting on the session, which reports no loading of its own.
    content = <CenteredProgress label={dict.general.loading} />;
  } else {
    content = (
      <RoleFields
        key={record.member?.membershipId ?? 'add'}
        dict={dict}
        workspaceId={workspaceId}
        member={record.member}
        actorId={actorId}
        actorRole={actorRole}
        onDone={onDone}
      />
    );
  }

  return (
    <TabFormSection
      heading={membershipId ? t.changeRole : t.addMember}
      testId={membershipId ? 'ws-member-role-form' : 'ws-member-add-form'}
    >
      {content}
    </TabFormSection>
  );
}

const isAssignable = (role: string): role is AssignableWorkspaceRole =>
  (ASSIGNABLE_WORKSPACE_ROLES as readonly string[]).includes(role);

/** The member's own role is shown even when it cannot be given, such as legacy `member`. */
const rolesNotOffered = (items: readonly { id: string }[], offered: readonly string[]) =>
  items.flatMap((item) => (offered.includes(item.id) ? [] : [item.id]));

/**
 * With no one new picked there is no one to add, so the note says how to change a role: by
 * picking one member, or from their row while this form keeps the role it added people with.
 */
const pickedAlertTexts = (
  t: Dictionary['workspaces']['members'],
  newPeopleCount: number,
  roleKept: boolean,
) => {
  if (newPeopleCount > 0) return t;
  return { ...t, existingMany: roleKept ? t.existingRoleKept : t.existingNoneNew };
};

/** The role field's help, saying why the role cannot be changed when it cannot. */
function roleHelpFor(
  t: Dictionary['workspaces']['members'],
  state: {
    roleKept: boolean;
    target: WorkspaceAccessMember | null;
    actorId?: string;
    offered: readonly string[];
  },
): string {
  const { roleKept, target, actorId, offered } = state;
  if (roleKept) return t.roleKeptHelp;
  if (!target || !actorId || offered.length > 0) return t.roleHelp;
  return target.userId === actorId ? t.roleOwnHelp : t.roleOwnerHelp;
}

interface RoleFieldsProps {
  dict: Dictionary;
  workspaceId: string;
  /** The member as read for this form, or null to add people. Seeds the role on mount. */
  member: WorkspaceAccessMember | null;
  actorId?: string;
  actorRole: string;
  onDone: () => void;
}

function RoleFields({
  dict,
  workspaceId,
  member,
  actorId,
  actorRole,
  onDone,
}: Readonly<RoleFieldsProps>) {
  const t = dict.workspaces.members;
  const { token } = useKeycloak();
  const { addNotification } = useNotificationStore();
  const writer = useWorkspaceAccessWriter(workspaceId);
  const scope: UserSearchScope = { kind: 'workspace', id: workspaceId };
  const { picked, setPicked, withGuid, withoutGuid, tooManyPicked, severalPicked, addPicked } =
    usePickedPeople(dict, scope);
  const picks = usePickedMembers(workspaceId, member ? [] : picked);
  const { newPeople } = picks;
  // Set once an add succeeds: the people already added keep the role they were added with, and
  // anyone added after them gets it too, so no member picked alone is edited instead.
  const [roleKept, setRoleKept] = useState(false);
  const found = roleKept ? null : picks.found;
  const target = member ?? found;
  const [role, setRole] = useState<string>(member?.role ?? WorkspaceMembershipRole.viewer);
  const [seededFor, setSeededFor] = useState<string | null>(null);
  const foundId = found?.membershipId ?? null;
  if (foundId !== seededFor) {
    // Start from the found member's role, and from viewer once they are no longer the one picked.
    setSeededFor(foundId);
    if (!roleKept) setRole(found?.role ?? WorkspaceMembershipRole.viewer);
  }
  const [saving, setSaving] = useState(false);

  const offered: readonly string[] = actorId
    ? assignableWorkspaceRolesFor({
        actor: { userId: actorId, role: actorRole },
        member: target ?? { userId: null, role: null },
      })
    : [];
  const roleItems = WORKSPACE_MEMBERSHIP_ROLES.filter(
    (code) => offered.includes(code) || code === target?.role,
  ).map((code) => ({ id: code, label: workspaceRoleName(dict, code) }));
  const roleHelp = roleHelpFor(t, { roleKept, target, actorId, offered });

  const chosenRole = isAssignable(role) && offered.includes(role) ? role : null;
  // Members picked with others keep their role, so only the others are added.
  const hasPeople =
    target !== null || (newPeople.length > 0 && withoutGuid.length === 0 && !tooManyPicked);
  // An add has no role to compare with, so it always differs.
  const changed = role !== target?.role;
  // Nothing saves until the check of who is already a member has passed, on every read of it.
  const canSave =
    Boolean(token) && picks.checked && hasPeople && chosenRole !== null && changed && !saving;

  const changeRole = async (activeToken: string, current: WorkspaceAccessMember) => {
    if (!chosenRole) return;
    try {
      await writer.setRole(activeToken, current.membershipId, chosenRole);
      addNotification({ text: t.roleSuccess, type: 'success' });
      onDone();
    } catch (err: unknown) {
      addNotification({
        text: apiErrorMessage(err, dict.apiErrors) ?? t.roleError,
        type: 'error',
        consoleError: err,
      });
    }
  };

  const save = async () => {
    if (!token || !canSave || !chosenRole) return;
    setSaving(true);
    try {
      if (target) {
        await changeRole(token, target);
      } else if (
        await addPicked(
          token,
          [],
          {
            add: async (activeToken, userId) => {
              const added = await writer.add(
                activeToken,
                { userId, role: chosenRole },
                { refresh: false },
              );
              setRoleKept(true);
              return added;
            },
            // Everyone is added in no group, so trying again skips those already added.
            updateGroups: () => Promise.resolve(),
            refresh: writer.refresh,
          },
          t,
          newPeople,
        )
      ) {
        onDone();
      }
    } finally {
      setSaving(false);
    }
  };

  let saveLabel = t.save;
  if (!target) {
    saveLabel =
      newPeople.length > 1 ? fillTemplate(t.addMany, { count: String(newPeople.length) }) : t.add;
  }
  if (saving) saveLabel = t.saving;

  return (
    <>
      {member ? (
        <p className="d-flex flex-column" data-testid="ws-member-identity">
          <span>{member.displayLabel ?? t.unnamed}</span>
          {member.email && <SecondaryText>{member.email}</SecondaryText>}
        </p>
      ) : (
        // Outside the form: Enter in the search box picks a person rather than submitting.
        <div className={styles.searchStep}>
          <p>{t.searchStep}</p>
          <UserSearchPicker scope={scope} disabled={saving} multi={true} onSelect={setPicked} />
        </div>
      )}
      <Form
        className={styles.fieldStack}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <NotSignedInAlerts
          dict={dict}
          withGuid={withGuid}
          withoutGuid={withoutGuid}
          severalPicked={severalPicked}
          tooManyPicked={tooManyPicked}
          testIdPrefix="ws-member"
        />
        <PickedMembersAlerts
          picks={picks}
          editing={found !== null}
          texts={pickedAlertTexts(t, newPeople.length, roleKept)}
          testIdPrefix="ws-member"
        />
        <Select
          size="medium"
          label={t.role}
          description={roleHelp}
          items={roleItems}
          disabledKeys={rolesNotOffered(roleItems, offered)}
          selectedKey={role}
          onSelectionChange={(key: Key | null) => {
            if (key !== null) setRole(String(key));
          }}
          isDisabled={saving || roleKept || offered.length === 0}
          data-testid="ws-member-role-select"
        />
        <div className={styles.actions}>
          <Button
            type="submit"
            variant="primary"
            isDisabled={!canSave}
            data-testid="ws-member-submit-button"
          >
            {saveLabel}
          </Button>
          <Button
            type="button"
            variant="secondary"
            isDisabled={saving}
            onPress={onDone}
            data-testid="ws-member-cancel-button"
          >
            {t.cancel}
          </Button>
        </div>
      </Form>
    </>
  );
}

export default WorkspaceMemberForm;
