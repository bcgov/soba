'use client';

import { useState } from 'react';
import {
  Button,
  Checkbox,
  CheckboxGroup,
  Form,
  InlineAlert,
} from '@bcgov/design-system-react-components';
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
import { TabFormSection, TabFormUnavailable } from '@/src/features/workspaces/ui/TabForm';
import type { Dictionary } from '@/src/types/dictionary';
import type { UserSearchScope } from '@/src/types/userSearch';
import {
  FORM_PERMISSIONS_GROUPS_LIMIT,
  type FormGroupSource,
  type FormPermissionsGroupChoice,
  type FormPermissionsMember,
} from '@/src/types/formPermissions';
import {
  useFormPermissionsGroups,
  useFormPermissionsMember,
  useFormPermissionsWriter,
} from '../data/useFormPermissions';
import { FormGroupChip, FormGroupChips } from './FormGroupChip';
import { fillTemplate } from '@/src/shared/util/stringUtils';
import styles from '@/src/features/workspaces/ui/WorkspaceForm.module.css';
import layoutStyles from './FormPermissions.module.css';

/** The groups the person is in on the form now: the workspace's, less removed, plus added. */
export const groupIdsOnForm = (member: FormPermissionsMember | null): string[] =>
  member?.groups.filter((group) => group.source !== 'removed').map((group) => group.id) ?? [];

/**
 * How each group would show once saved. A group the workspace gives the person is a default while
 * chosen and removed while not; any other chosen group is added.
 */
export const previewSources = (
  member: FormPermissionsMember | null,
  choices: FormPermissionsGroupChoice[],
  chosen: string[],
): PreviewGroup[] => {
  const fromWorkspace = new Set(
    member?.groups.filter((group) => group.source !== 'added').map((group) => group.id) ?? [],
  );
  return choices.flatMap((group): PreviewGroup[] => {
    const isChosen = chosen.includes(group.id);
    if (fromWorkspace.has(group.id)) {
      return [{ ...group, source: isChosen ? 'workspace' : 'removed' }];
    }
    return isChosen ? [{ ...group, source: 'added' }] : [];
  });
};

type PreviewGroup = { id: string; name: string; source: FormGroupSource };

export interface FormPermissionsFormProps {
  dict: Dictionary;
  formId: string;
  /** The person to edit. Left out, the form finds people to add. */
  membershipId?: string;
  onDone: () => void;
}

/**
 * Add people to groups on this form, or change one person's groups on it. An edit reads the person
 * on their own rather than taking the list's row, so the fields start from their groups as they are
 * now.
 */
export function FormPermissionsForm({
  dict,
  formId,
  membershipId,
  onDone,
}: Readonly<FormPermissionsFormProps>) {
  const t = dict.formPermissions;
  const authDefaults = useAuthErrorDefaults();
  const groups = useFormPermissionsGroups(formId);
  const record = useFormPermissionsMember(formId, membershipId ?? null);

  let content: React.ReactNode;
  if (record.error) {
    // Editing without the record would start from no groups and replace theirs.
    content = (
      <TabFormUnavailable
        message={messageForDataError(record.error, { ...authDefaults, failed: t.memberLoadError })}
        testId="form-member-load-error"
        cancelLabel={t.cancel}
        cancelTestId="form-member-cancel-button"
        onCancel={onDone}
      />
    );
  } else if (groups.error) {
    content = (
      <TabFormUnavailable
        message={messageForDataError(groups.error, { ...authDefaults, failed: t.groupsLoadError })}
        testId="form-member-groups-error"
        cancelLabel={t.cancel}
        cancelTestId="form-member-cancel-button"
        onCancel={onDone}
      />
    );
  } else if (!groups.groups || (membershipId && !record.member)) {
    // Also covers a read still waiting on the session, which reports no loading of its own.
    content = <CenteredProgress label={dict.general.loading} />;
  } else {
    content = (
      <MemberFields
        key={record.member?.membershipId ?? 'add'}
        dict={dict}
        formId={formId}
        member={record.member}
        groups={groups.groups}
        groupsTruncated={groups.truncated}
        onDone={onDone}
      />
    );
  }

  return (
    <TabFormSection
      heading={membershipId ? t.editGroups : t.addPerson}
      testId={membershipId ? 'form-member-edit-form' : 'form-member-add-form'}
    >
      {content}
    </TabFormSection>
  );
}

/**
 * The groups offered, plus the person's groups past the last one read. Whether the caller may change
 * one of those is not known here, so it is offered and the server refuses it if not.
 */
function groupChoices(
  groups: FormPermissionsGroupChoice[],
  member: FormPermissionsMember | null,
  truncated: boolean,
): FormPermissionsGroupChoice[] {
  if (!truncated || !member) return groups;
  const listed = new Set(groups.map((group) => group.id));
  return [
    ...groups,
    ...member.groups
      .filter((group) => !listed.has(group.id))
      .map(({ id, name }) => ({ id, name, changeable: true })),
  ];
}

interface MemberFieldsProps {
  dict: Dictionary;
  formId: string;
  /** The person as read for this form, or null to add people. Seeds the fields on mount. */
  member: FormPermissionsMember | null;
  groups: FormPermissionsGroupChoice[];
  groupsTruncated: boolean;
  onDone: () => void;
}

/** Groups added or removed between `initial` and `next`, ignoring groups not in `offered`. */
const groupDelta = (initial: string[], next: string[], offered?: Set<string>) => {
  const initialSet = new Set(initial);
  const nextSet = new Set(next);
  return {
    add: next.filter((id) => !initialSet.has(id)),
    remove: initial.filter((id) => (!offered || offered.has(id)) && !nextSet.has(id)),
  };
};

function MemberFields({
  dict,
  formId,
  member,
  groups,
  groupsTruncated,
  onDone,
}: Readonly<MemberFieldsProps>) {
  const t = dict.formPermissions;
  const { token } = useKeycloak();
  const { addNotification } = useNotificationStore();
  const writer = useFormPermissionsWriter(formId);
  const scope: UserSearchScope = { kind: 'form', id: formId };
  const { picked, setPicked, withGuid, withoutGuid, tooManyPicked, severalPicked, addPicked } =
    usePickedPeople(dict, scope);
  const [initialGroupIds] = useState<string[]>(() => groupIdsOnForm(member));
  const [groupIds, setGroupIds] = useState<string[]>(initialGroupIds);
  const [saving, setSaving] = useState(false);

  const choices = groupChoices(groups, member, groupsTruncated);
  const choiceIds = new Set(choices.map((group) => group.id));
  // A group deleted while the form is open drops out of the choices and of what is saved.
  const chosen = groupIds.filter((id) => choiceIds.has(id));

  // An edit may leave the person in no group on the form; an add needs a group to put them in.
  const canSave =
    Boolean(token) &&
    !saving &&
    (member !== null ||
      (picked.length > 0 && withoutGuid.length === 0 && !tooManyPicked && chosen.length > 0));

  const save = async () => {
    if (!token || !canSave) return;
    setSaving(true);
    try {
      if (member) {
        const delta = groupDelta(initialGroupIds, chosen, choiceIds);
        if (delta.add.length === 0 && delta.remove.length === 0) {
          onDone();
          return;
        }
        try {
          await writer.patchGroups(token, member.membershipId, delta);
          addNotification({ text: t.updateSuccess, type: 'success' });
          onDone();
        } catch (err: unknown) {
          addNotification({
            // A refusal's own reason, such as the form's last administrator; else generic.
            text: apiErrorMessage(err, dict.apiErrors) ?? t.updateError,
            type: 'error',
            consoleError: err,
          });
        }
      } else if (
        await addPicked(
          token,
          chosen,
          {
            add: (activeToken, userId, nextGroups) =>
              writer.add(activeToken, userId, nextGroups, { refresh: false }),
            updateGroups: (activeToken, membershipId, previousGroups, nextGroups) =>
              writer.patchGroups(
                activeToken,
                membershipId,
                { add: nextGroups.filter((id) => !previousGroups.includes(id)), remove: [] },
                { refresh: false },
              ),
            additive: true,
            refresh: writer.refresh,
          },
          t,
        )
      ) {
        onDone();
      }
    } finally {
      setSaving(false);
    }
  };

  const truncatedNote = lookupTruncatedNote(dict.general.lookupTruncated, {
    truncated: groupsTruncated,
    limit: FORM_PERMISSIONS_GROUPS_LIMIT,
  });
  const groupsHelp = [
    member ? t.editGroupsHelp : t.addGroupsHelp,
    choices.some((group) => !group.changeable) && t.guardedGroupsHelp,
    truncatedNote,
  ]
    .filter(Boolean)
    .join(' ');
  let saveLabel = t.save;
  if (!member) {
    saveLabel =
      picked.length > 1 ? fillTemplate(t.addMany, { count: String(picked.length) }) : t.add;
  }
  if (saving) saveLabel = t.saving;
  const preview = member ? previewSources(member, choices, chosen) : [];

  return (
    <>
      {member ? (
        <p className={layoutStyles.identity} data-testid="form-member-identity">
          <span>{member.displayLabel ?? t.unnamed}</span>
          {member.email && <SecondaryText>{member.email}</SecondaryText>}
        </p>
      ) : (
        // Outside the form: Enter in the search box picks a person rather than submitting.
        <div className={layoutStyles.searchSection}>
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
        {!member && (
          <InlineAlert
            title={t.outsideWorkspaceTitle}
            description={t.outsideWorkspace}
            variant="info"
            data-testid="form-member-outside-workspace"
          />
        )}
        <NotSignedInAlerts
          dict={dict}
          withGuid={withGuid}
          withoutGuid={withoutGuid}
          severalPicked={severalPicked}
          tooManyPicked={tooManyPicked}
          testIdPrefix="form-member"
        />
        <CheckboxGroup
          label={t.groups}
          description={groupsHelp}
          value={chosen}
          onChange={setGroupIds}
          isRequired={!member}
          errorMessage={t.groupsRequired}
          isDisabled={saving}
        >
          {choices.map((group) => (
            <Checkbox
              key={group.id}
              value={group.id}
              isDisabled={!group.changeable}
              data-testid={`form-member-group-checkbox-${group.id}`}
            >
              {group.name}
            </Checkbox>
          ))}
        </CheckboxGroup>
        {member && (
          <div data-testid="form-member-preview">
            <p className={layoutStyles.previewLabel}>{t.preview}</p>
            {preview.length === 0 ? (
              <SecondaryText>{t.noGroups}</SecondaryText>
            ) : (
              <FormGroupChips>
                {preview.map((group) => (
                  <FormGroupChip
                    key={group.id}
                    dict={dict}
                    name={group.name}
                    source={group.source}
                    data-testid={`form-member-preview-${group.id}`}
                  />
                ))}
              </FormGroupChips>
            )}
          </div>
        )}
        <div className={styles.actions}>
          <Button
            type="submit"
            variant="primary"
            isDisabled={!canSave}
            data-testid="form-member-submit-button"
          >
            {saveLabel}
          </Button>
          <Button
            type="button"
            variant="secondary"
            isDisabled={saving}
            onPress={onDone}
            data-testid="form-member-cancel-button"
          >
            {t.cancel}
          </Button>
        </div>
      </Form>
    </>
  );
}

export default FormPermissionsForm;
