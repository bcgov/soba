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
import { useUserFromSearchWriter } from '@/src/features/user-search/data/useUserSearch';
import { UserSearchPicker } from '@/src/features/user-search/ui/UserSearchPicker';
import { TabFormSection, TabFormUnavailable } from '@/src/features/workspaces/ui/TabForm';
import type { Dictionary } from '@/src/types/dictionary';
import type { UserSearchScope, UserSearchUser } from '@/src/types/userSearch';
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
import styles from '@/src/features/workspaces/ui/WorkspaceForm.module.css';

const keyOf = (person: UserSearchUser) => `${person.identityProvider}:${person.subject}`;

const nameOf = (person: UserSearchUser) =>
  person.displayName ?? person.email ?? person.username ?? person.subject;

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

/** The groups offered, plus the person's groups past the last one read. */
function groupChoices(
  groups: FormPermissionsGroupChoice[],
  member: FormPermissionsMember | null,
  truncated: boolean,
): FormPermissionsGroupChoice[] {
  if (!truncated || !member) return groups;
  const listed = new Set(groups.map((group) => group.id));
  return [
    ...groups,
    ...member.groups.filter((group) => !listed.has(group.id)).map(({ id, name }) => ({ id, name })),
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

function MemberFields({
  dict,
  formId,
  member,
  groups,
  groupsTruncated,
  onDone,
}: Readonly<MemberFieldsProps>) {
  const t = dict.formPermissions;
  const access = dict.workspaces.access;
  const { token } = useKeycloak();
  const { addNotification } = useNotificationStore();
  const writer = useFormPermissionsWriter(formId);
  const scope: UserSearchScope = { kind: 'form', id: formId };
  const userWriter = useUserFromSearchWriter(scope);

  const [picked, setPicked] = useState<UserSearchUser[]>([]);
  /** Users made for picked people, so trying again after a failed add only adds. */
  const [madeIds, setMadeIds] = useState<Record<string, string>>({});
  /** People added by an earlier try that failed for others; trying again skips them. */
  const [addedKeys, setAddedKeys] = useState<string[]>([]);
  const [groupIds, setGroupIds] = useState<string[]>(() => groupIdsOnForm(member));
  const [saving, setSaving] = useState(false);

  const choices = groupChoices(groups, member, groupsTruncated);
  // A group deleted while the form is open drops out of the choices and of what is saved.
  const chosen = groupIds.filter((id) => choices.some((group) => group.id === id));

  // Someone who has never signed in has no user; adding them makes one from the directory,
  // which needs the directory's guid for them.
  const userIdOf = (person: UserSearchUser): string | undefined =>
    person.sobaUserId ?? madeIds[keyOf(person)];
  const notSignedIn = picked.filter((person) => !userIdOf(person));
  const withGuid = notSignedIn.filter((person) => person.guid);
  const withoutGuid = notSignedIn.filter((person) => !person.guid);
  // An edit may leave the person in no group on the form; an add needs a group to put them in.
  const canSave =
    Boolean(token) &&
    !saving &&
    (member !== null || (picked.length > 0 && withoutGuid.length === 0 && chosen.length > 0));
  const single = picked.length === 1;

  /** The user to add: the picked person's own, or one made for them. */
  const userIdToAdd = async (
    activeToken: string,
    person: UserSearchUser,
    made: Record<string, string>,
  ): Promise<string> => {
    const existing = person.sobaUserId ?? made[keyOf(person)];
    if (existing) return existing;
    if (!person.guid) throw new Error('No person to add');
    const created = await userWriter.create(activeToken, {
      identityProvider: person.identityProvider,
      guid: person.guid,
    });
    if (created.status !== 'applied') throw new Error('The SOBA user was not made');
    made[keyOf(person)] = created.value.userId;
    return created.value.userId;
  };

  /** A refusal's own reason, such as the form's last administrator; anything else is generic. */
  const failureText = (err: unknown, fallback: string) =>
    apiErrorMessage(err, dict.apiErrors) ?? fallback;

  const addPicked = async (activeToken: string) => {
    const made = { ...madeIds };
    const added = [...addedKeys];
    const failures: { person: UserSearchUser; err: unknown }[] = [];
    const toAdd = picked.filter((person) => !added.includes(keyOf(person)));
    // Each person is added on their own, so one refusal leaves the others added.
    const results = await Promise.allSettled(
      toAdd.map(async (person) =>
        writer.add(activeToken, await userIdToAdd(activeToken, person, made), chosen),
      ),
    );
    results.forEach((result, index) => {
      const person = toAdd[index];
      if (result.status === 'fulfilled') added.push(keyOf(person));
      else failures.push({ person, err: result.reason });
    });
    setMadeIds(made);
    setAddedKeys(added);

    const addedNow = picked.filter((person) => added.includes(keyOf(person))).length;
    const successText =
      addedNow === 1 ? t.addSuccess : t.addSuccessMany.replace('{count}', String(addedNow));
    if (failures.length === 0) {
      addNotification({ text: successText, type: 'success' });
      onDone();
      return;
    }
    if (addedNow > 0) addNotification({ text: successText, type: 'success' });
    for (const { person, err } of failures) {
      const reason = failureText(err, t.addError);
      addNotification({
        text: single ? reason : `${nameOf(person)}: ${reason}`,
        type: 'error',
        consoleError: err,
      });
    }
  };

  const save = async () => {
    if (!token || !canSave) return;
    setSaving(true);
    try {
      if (member) {
        try {
          await writer.setGroups(token, member.membershipId, chosen);
          addNotification({ text: t.updateSuccess, type: 'success' });
          onDone();
        } catch (err: unknown) {
          addNotification({
            text: failureText(err, t.updateError),
            type: 'error',
            consoleError: err,
          });
        }
      } else {
        await addPicked(token);
      }
    } finally {
      setSaving(false);
    }
  };

  const truncatedNote = lookupTruncatedNote(dict.general.lookupTruncated, {
    truncated: groupsTruncated,
    limit: FORM_PERMISSIONS_GROUPS_LIMIT,
  });
  const groupsHelp = member ? t.editGroupsHelp : t.addGroupsHelp;
  let saveLabel = t.save;
  if (!member) {
    saveLabel = picked.length > 1 ? t.addMany.replace('{count}', String(picked.length)) : t.add;
  }
  if (saving) saveLabel = t.saving;
  const names = (people: UserSearchUser[]) => people.map(nameOf).join(', ');
  const preview = member ? previewSources(member, choices, chosen) : [];

  return (
    <>
      {member ? (
        <p className="d-flex flex-column" data-testid="form-member-identity">
          <span>{member.displayLabel ?? t.unnamed}</span>
          {member.email && <SecondaryText>{member.email}</SecondaryText>}
        </p>
      ) : (
        // Outside the form: Enter in the search box picks a person rather than submitting.
        <div className="mb-4">
          <p>{t.searchStep}</p>
          <UserSearchPicker scope={scope} multi={true} onSelect={setPicked} />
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
        {withGuid.length > 0 && (
          <InlineAlert
            title={access.notSignedInTitle}
            description={
              single
                ? access.notSignedIn
                : access.notSignedInMany.replace('{names}', names(withGuid))
            }
            variant="info"
            data-testid="form-member-not-signed-in"
          />
        )}
        {withoutGuid.length > 0 && (
          <InlineAlert
            title={access.notSignedInTitle}
            description={
              single
                ? access.notSignedInNoId
                : access.notSignedInNoIdMany.replace('{names}', names(withoutGuid))
            }
            variant="info"
            data-testid="form-member-not-signed-in-no-id"
          />
        )}
        <CheckboxGroup
          label={t.groups}
          description={truncatedNote ? `${groupsHelp} ${truncatedNote}` : groupsHelp}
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
              data-testid={`form-member-group-checkbox-${group.id}`}
            >
              {group.name}
            </Checkbox>
          ))}
        </CheckboxGroup>
        {member && (
          <div data-testid="form-member-preview">
            <p className="mb-1">{t.preview}</p>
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
