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
import type { Dictionary } from '@/src/types/dictionary';
import type { UserSearchScope, UserSearchUser } from '@/src/types/userSearch';
import type { WorkspaceAccessGroup, WorkspaceAccessMember } from '@/src/types/workspaceAccess';
import type { WorkspaceGroup } from '@/src/types/workspaceGroups';
import { useWorkspaceAccessMember } from '../data/useWorkspaceAccessMember';
import { useWorkspaceAccessWriter } from '../data/useWorkspaceAccessWriter';
import { useWorkspaceGroups } from '../data/useWorkspaceGroups';
import { TabFormSection, TabFormUnavailable } from './TabForm';
import styles from './WorkspaceForm.module.css';
import { fillTemplate } from '@/src/shared/util/stringUtils';

/** The groups API's largest page; a workspace with more lists only these. */
const GROUP_CHOICES_LIMIT = 100;

/**
 * The most people one add takes. The API limits each address to 60 requests a minute, and the
 * searches that found the people count too. Each person costs up to two requests (a user made for
 * someone not signed in, then the add), so ten leaves room for the searches and the reads after.
 */
const MAX_PEOPLE_PER_ADD = 10;

/**
 * How many picked people are saved at once. This only keeps a few requests open at a time; it does
 * not spread them over the minute, so it does nothing for the rate limit.
 */
const ADD_BATCH_SIZE = 5;

/** `items` in runs of `size`, in order. */
const inBatches = <T,>(items: T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size),
  );

const keyOf = (person: UserSearchUser) => `${person.identityProvider}:${person.subject}`;

const nameOf = (person: UserSearchUser) =>
  person.displayName ?? person.email ?? person.username ?? person.subject;

/** A person an earlier try added, and the groups they were last saved with. */
interface AddedPerson {
  membershipId: string;
  groupIds: string[];
}

const sameGroups = (a: string[], b: string[]) =>
  a.length === b.length && a.every((id) => b.includes(id));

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
 * as they are now.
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
  const userWriter = useUserFromSearchWriter(scope);

  const [picked, setPicked] = useState<UserSearchUser[]>([]);
  /** Users made for picked people, so trying again after a failed add only adds. */
  const [madeIds, setMadeIds] = useState<Record<string, string>>({});
  /**
   * People added by an earlier try that failed for others. Trying again skips them, or saves the
   * groups now checked if those changed.
   */
  const [addedPeople, setAddedPeople] = useState<Record<string, AddedPerson>>({});
  const [groupIds, setGroupIds] = useState<string[]>(
    () => member?.groups.map((group) => group.id) ?? [],
  );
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
  const tooManyPicked = picked.length > MAX_PEOPLE_PER_ADD;
  const hasPeople =
    member !== null || (picked.length > 0 && withoutGuid.length === 0 && !tooManyPicked);
  const canSave = Boolean(token) && hasPeople && chosen.length > 0 && !saving;
  // With one person picked, messages need not say who; with several, they name whom they mean.
  const severalPicked = picked.length > 1;

  /** The user to add: the picked person's own, or one made for them. */
  const userIdToAdd = async (
    activeToken: string,
    person: UserSearchUser,
    made: Record<string, string>,
  ): Promise<string> => {
    const existing = person.sobaUserId ?? made[keyOf(person)];
    if (existing) return existing;
    if (!person.guid) throw new Error('No person to add');
    // The searches are read again once, after the last person is saved.
    const created = await userWriter.create(
      activeToken,
      { identityProvider: person.identityProvider, guid: person.guid },
      { refresh: false },
    );
    if (created.status !== 'applied') throw new Error('The SOBA user was not made');
    made[keyOf(person)] = created.value.userId;
    return created.value.userId;
  };

  /** A refusal's own reason, such as a person who already has access; anything else is generic. */
  const failureText = (err: unknown, fallback: string) =>
    apiErrorMessage(err, dict.apiErrors) ?? fallback;

  const addPicked = async (activeToken: string) => {
    const made = { ...madeIds };
    const added = { ...addedPeople };
    const failures: { person: UserSearchUser; err: unknown }[] = [];
    // Someone already added in the groups checked has nothing left to save.
    const toSave = picked.filter((person) => {
      const earlier = added[keyOf(person)];
      return !earlier || !sameGroups(earlier.groupIds, chosen);
    });
    const madeBefore = Object.keys(made).length;
    // Each person is saved on their own, so one refusal leaves the others saved. The lists are
    // read again once at the end rather than after each person, which with MAX_PEOPLE_PER_ADD is
    // what keeps an add under the API's request limit.
    const saveOne = async (person: UserSearchUser): Promise<string> => {
      const earlier = added[keyOf(person)];
      if (earlier) {
        await writer.setGroups(activeToken, earlier.membershipId, chosen, { refresh: false });
        return earlier.membershipId;
      }
      const userId = await userIdToAdd(activeToken, person, made);
      const result = await writer.add(activeToken, userId, chosen, { refresh: false });
      if (result.status !== 'applied') throw new Error('The person was not added');
      return result.value.membershipId;
    };
    const results: PromiseSettledResult<string>[] = [];
    for (const batch of inBatches(toSave, ADD_BATCH_SIZE)) {
      // One batch after another, so no more than a batch's requests are open at once.
      // eslint-disable-next-line no-await-in-loop
      results.push(...(await Promise.allSettled(batch.map(saveOne))));
    }
    // Read even when every save failed: a user made before a failed add is now signed in.
    await Promise.all([
      writer.refresh(),
      Object.keys(made).length > madeBefore ? userWriter.refresh() : undefined,
    ]);
    let savedNow = 0;
    results.forEach((result, index) => {
      const person = toSave[index];
      if (result.status === 'fulfilled') {
        added[keyOf(person)] = { membershipId: result.value, groupIds: chosen };
        savedNow += 1;
      } else {
        failures.push({ person, err: result.reason });
      }
    });
    setMadeIds(made);
    setAddedPeople(added);

    // Only the people saved by this try: those from an earlier one were already reported.
    const successText =
      savedNow === 1
        ? t.addSuccess
        : fillTemplate(t.addSuccessMany, { count: savedNow.toString() });
    if (savedNow > 0) addNotification({ text: successText, type: 'success' });
    if (failures.length === 0) {
      onDone();
      return;
    }
    for (const { person, err } of failures) {
      const reason = failureText(err, t.addError);
      addNotification({
        text: severalPicked ? `${nameOf(person)}: ${reason}` : reason,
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
    limit: GROUP_CHOICES_LIMIT,
  });
  let saveLabel = t.save;
  if (!member) {
    saveLabel =
      picked.length > 1 ? fillTemplate(t.addMany, { count: String(picked.length) }) : t.add;
  }
  if (saving) saveLabel = t.saving;
  /**
   * An alert about some of the people picked. Its grammar follows how many it lists, and it names
   * them unless they are the only person picked.
   */
  const alertText = (
    people: UserSearchUser[],
    wording: { unnamed: string; one: string; many: string },
  ) => {
    if (!severalPicked) return wording.unnamed;
    if (people.length === 1) return fillTemplate(wording.one, { name: nameOf(people[0]) });
    return fillTemplate(wording.many, { names: people.map(nameOf).join(', ') });
  };

  return (
    <>
      {member ? (
        <p className="d-flex flex-column" data-testid="member-identity">
          <span>{member.displayLabel ?? t.unnamed}</span>
          {member.email && <SecondaryText>{member.email}</SecondaryText>}
        </p>
      ) : (
        // Outside the form: Enter in the search box picks a person rather than submitting.
        <div className="mb-4">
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
        {tooManyPicked && (
          <InlineAlert
            title={t.tooManyPickedTitle}
            description={fillTemplate(t.tooManyPicked, { max: String(MAX_PEOPLE_PER_ADD) })}
            variant="warning"
            data-testid="member-too-many"
          />
        )}
        {withGuid.length > 0 && (
          <InlineAlert
            title={t.notSignedInTitle}
            description={alertText(withGuid, {
              unnamed: t.notSignedIn,
              one: t.notSignedInOne,
              many: t.notSignedInMany,
            })}
            variant="info"
            data-testid="member-not-signed-in"
          />
        )}
        {withoutGuid.length > 0 && (
          <InlineAlert
            title={t.notSignedInTitle}
            description={alertText(withoutGuid, {
              unnamed: t.notSignedInNoId,
              one: t.notSignedInNoIdOne,
              many: t.notSignedInNoIdMany,
            })}
            variant="info"
            data-testid="member-not-signed-in-no-id"
          />
        )}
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
