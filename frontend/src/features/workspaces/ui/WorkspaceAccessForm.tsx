'use client';

import { useState } from 'react';
import { Button, Checkbox, CheckboxGroup, Form } from '@bcgov/design-system-react-components';
import { CenteredProgress } from '@/app/ui/base/CenteredProgress';
import { SecondaryText } from '@/src/components/SecondaryText';
import { useKeycloak } from '@/lib/hooks/useKeycloak';
import { useNotificationStore } from '@/lib/hooks/useNotificationStore';
import { apiErrorMessage, messageForDataError } from '@/src/shared/api/dataError';
import { useAuthErrorDefaults } from '@/src/shared/api/useDataErrorNotice';
import { lookupTruncatedNote } from '@/src/shared/list/lookupOptions';
import { usePickedPeople } from '@/src/features/user-search/data/usePickedPeople';
import { NotSignedInAlerts } from '@/src/features/user-search/ui/NotSignedInAlerts';
import { UserSearchPicker } from '@/src/features/user-search/ui/UserSearchPicker';
import type { Dictionary } from '@/src/types/dictionary';
import type { UserSearchScope } from '@/src/types/userSearch';
import type { WorkspaceAccessGroup, WorkspaceAccessMember } from '@/src/types/workspaceAccess';
import type { WorkspaceGroup } from '@/src/types/workspaceGroups';
import { usePickedMembers } from '../data/usePickedMembers';
import { useWorkspaceAccessMember } from '../data/useWorkspaceAccessMember';
import { useWorkspaceAccessWriter } from '../data/useWorkspaceAccessWriter';
import { useWorkspaceGroups } from '../data/useWorkspaceGroups';
import { PickedMembersAlerts } from './PickedMembersAlerts';
import { TabFormSection, TabFormUnavailable } from './TabForm';
import styles from './WorkspaceForm.module.css';
import { fillTemplate } from '@/src/shared/util/stringUtils';

/** The groups API's largest page; a workspace with more lists only these. */
const GROUP_CHOICES_LIMIT = 100;

export interface WorkspaceAccessFormProps {
  dict: Dictionary;
  workspaceId: string;
  /** The member to edit. Left out, the form finds a person to add. */
  membershipId?: string;
  onDone: () => void;
}

/**
 * Add people to the workspace in the groups chosen, or change a member's groups. An edit reads
 * the member on their own rather than taking the list's row, so the fields start from their groups
 * as they are now. Picking someone already in the workspace edits them instead: alone, the form
 * starts from their groups; with others, the groups checked are added to theirs.
 */
export function WorkspaceAccessForm({
  dict,
  workspaceId,
  membershipId,
  onDone,
}: Readonly<WorkspaceAccessFormProps>) {
  const t = dict.workspaces.access;
  const authDefaults = useAuthErrorDefaults();
  const groups = useWorkspaceGroups(workspaceId, {
    offset: 0,
    limit: GROUP_CHOICES_LIMIT,
    sort: 'name:asc',
  });
  const record = useWorkspaceAccessMember(workspaceId, membershipId ?? null);

  let content: React.ReactNode;
  if (record.error) {
    // Editing without the record would start from no groups and replace theirs.
    content = (
      <TabFormUnavailable
        message={messageForDataError(record.error, { ...authDefaults, failed: t.memberLoadError })}
        testId="member-load-error"
        cancelLabel={t.cancel}
        cancelTestId="member-cancel-button"
        onCancel={onDone}
      />
    );
  } else if (groups.error) {
    // Without the group list there is nothing to choose from.
    content = (
      <TabFormUnavailable
        message={messageForDataError(groups.error, { ...authDefaults, failed: t.groupsLoadError })}
        testId="member-groups-error"
        cancelLabel={t.cancel}
        cancelTestId="member-cancel-button"
        onCancel={onDone}
      />
    );
  } else if (groups.total === undefined || (membershipId && !record.member)) {
    // Also covers a read still waiting on the session, which reports no loading of its own.
    content = <CenteredProgress label={dict.general.loading} />;
  } else {
    content = (
      <MemberFields
        key={record.member?.membershipId ?? 'add'}
        dict={dict}
        workspaceId={workspaceId}
        member={record.member}
        groups={groups.rows}
        groupsTruncated={groups.total > groups.rows.length}
        onDone={onDone}
      />
    );
  }

  return (
    <TabFormSection
      heading={membershipId ? t.editMember : t.addMember}
      testId={membershipId ? 'workspace-member-edit-form' : 'workspace-member-add-form'}
    >
      {content}
    </TabFormSection>
  );
}

/**
 * The groups read, plus a member's groups past the last one read. When every group was read, a
 * member's group missing from them has been deleted and is not offered.
 */
function groupChoices(
  groups: WorkspaceGroup[],
  member: WorkspaceAccessMember | null,
  truncated: boolean,
): WorkspaceAccessGroup[] {
  if (!truncated || !member) return groups;
  const listed = new Set(groups.map((group) => group.id));
  return [...groups, ...member.groups.filter((group) => !listed.has(group.id))];
}

interface MemberFieldsProps {
  dict: Dictionary;
  workspaceId: string;
  /** The member as read for this form, or null to add one. Seeds the fields on mount. */
  member: WorkspaceAccessMember | null;
  groups: WorkspaceGroup[];
  groupsTruncated: boolean;
  onDone: () => void;
}

function MemberFields({
  dict,
  workspaceId,
  member,
  groups,
  groupsTruncated,
  onDone,
}: Readonly<MemberFieldsProps>) {
  const t = dict.workspaces.access;
  const { token } = useKeycloak();
  const { addNotification } = useNotificationStore();
  const writer = useWorkspaceAccessWriter(workspaceId);
  const scope: UserSearchScope = { kind: 'workspace', id: workspaceId };
  const { picked, setPicked, withGuid, withoutGuid, tooManyPicked, severalPicked, addPicked } =
    usePickedPeople(dict, scope);
  const picks = usePickedMembers(workspaceId, member ? [] : picked);
  const { existing, newPeople, found } = picks;
  const target = member ?? found;
  const [groupIds, setGroupIds] = useState<string[]>(
    () => member?.groups.map((group) => group.id) ?? [],
  );
  const [seededFor, setSeededFor] = useState<string | null>(null);
  const foundId = found?.membershipId ?? null;
  if (foundId !== seededFor) {
    // Start from the found member's groups, and from none once they are no longer the one picked.
    setSeededFor(foundId);
    setGroupIds(found ? found.groups.map((group) => group.id) : []);
  }
  const [saving, setSaving] = useState(false);

  const choices = groupChoices(groups, target, groupsTruncated);
  // A group deleted while the form is open drops out of the choices and of what is saved.
  const chosen = groupIds.filter((id) => choices.some((group) => group.id === id));

  const hasPeople =
    target !== null || (picked.length > 0 && withoutGuid.length === 0 && !tooManyPicked);
  // Nothing saves until the check of who is already a member has passed, on every read of it.
  const canSave = Boolean(token) && picks.checked && hasPeople && chosen.length > 0 && !saving;

  const replaceGroups = async (activeToken: string, current: WorkspaceAccessMember) => {
    try {
      await writer.setGroups(activeToken, current.membershipId, chosen);
      addNotification({ text: t.updateSuccess, type: 'success' });
      onDone();
    } catch (err: unknown) {
      addNotification({
        // A refusal's own reason, such as the last Form administrator; else generic.
        text: apiErrorMessage(err, dict.apiErrors) ?? t.updateError,
        type: 'error',
        consoleError: err,
      });
    }
  };

  /** Adds the checked groups to each member's own, taking none away. Whether every one saved. */
  const addGroupsTo = async (activeToken: string, members: WorkspaceAccessMember[]) => {
    const changes = members.flatMap((current) => {
      const held = current.groups.map((group) => group.id);
      const next = [...new Set([...held, ...chosen])];
      return next.length > held.length ? [{ current, next }] : [];
    });
    const results = await Promise.allSettled(
      changes.map(({ current, next }) =>
        writer.setGroups(activeToken, current.membershipId, next, { refresh: false }),
      ),
    );
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') return;
      const reason = apiErrorMessage(result.reason, dict.apiErrors) ?? t.updateError;
      addNotification({
        text: `${changes[index].current.displayLabel ?? t.unnamed}: ${reason}`,
        type: 'error',
        consoleError: result.reason,
      });
    });
    const failed = results.filter((result) => result.status === 'rejected').length;
    if (results.length > failed) addNotification({ text: t.updateSuccess, type: 'success' });
    return failed === 0;
  };

  const save = async () => {
    if (!token || !canSave) return;
    setSaving(true);
    try {
      if (target) {
        await replaceGroups(token, target);
        return;
      }
      const membersSaved = await addGroupsTo(token, existing);
      // Refreshes once for both, after the last add.
      const peopleAdded = await addPicked(
        token,
        chosen,
        {
          add: (activeToken, userId, nextGroups) =>
            writer.add(activeToken, { userId, groupIds: nextGroups }, { refresh: false }),
          // A retry adds groups to those of people an earlier try added, as for members.
          updateGroups: (activeToken, membershipId, previousGroups, nextGroups) => {
            const union = [...new Set([...previousGroups, ...nextGroups])];
            return writer.setGroups(activeToken, membershipId, union, { refresh: false });
          },
          additive: true,
          refresh: writer.refresh,
        },
        t,
        newPeople,
      );
      if (membersSaved && peopleAdded) onDone();
    } finally {
      setSaving(false);
    }
  };

  const truncatedNote = lookupTruncatedNote(dict.general.lookupTruncated, {
    truncated: groupsTruncated,
    limit: GROUP_CHOICES_LIMIT,
  });
  // Counts only the people added: members picked with others get groups, not an add.
  let saveLabel = t.add;
  if (target || (newPeople.length === 0 && existing.length > 0)) saveLabel = t.save;
  else if (newPeople.length > 1) {
    saveLabel = fillTemplate(t.addMany, { count: String(newPeople.length) });
  }
  if (saving) saveLabel = t.saving;

  return (
    <>
      {member ? (
        <p className="d-flex flex-column" data-testid="member-identity">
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
          testIdPrefix="member"
        />
        <PickedMembersAlerts
          picks={picks}
          editing={found !== null}
          texts={t}
          testIdPrefix="member"
        />
        <CheckboxGroup
          label={t.groups}
          description={truncatedNote ? `${t.groupsHelp} ${truncatedNote}` : t.groupsHelp}
          value={chosen}
          onChange={setGroupIds}
          isRequired
          errorMessage={t.groupsRequired}
          isDisabled={saving}
        >
          {choices.map((group) => (
            <Checkbox
              key={group.id}
              value={group.id}
              data-testid={`member-group-checkbox-${group.id}`}
            >
              {group.name}
            </Checkbox>
          ))}
        </CheckboxGroup>
        <div className={styles.actions}>
          <Button
            type="submit"
            variant="primary"
            isDisabled={!canSave}
            data-testid="member-submit-button"
          >
            {saveLabel}
          </Button>
          <Button
            type="button"
            variant="secondary"
            isDisabled={saving}
            onPress={onDone}
            data-testid="member-cancel-button"
          >
            {t.cancel}
          </Button>
        </div>
      </Form>
    </>
  );
}

export default WorkspaceAccessForm;
