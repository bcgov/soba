'use client';

import { useMemo, useState } from 'react';
import { useNotificationStore } from '@/lib/hooks/useNotificationStore';
import type { WriteOutcome } from '@/src/shared/api/dataContracts';
import { apiErrorMessage } from '@/src/shared/api/dataError';
import { fillTemplate } from '@/src/shared/util/stringUtils';
import type { Dictionary } from '@/src/types/dictionary';
import type { UserSearchScope, UserSearchUser } from '@/src/types/userSearch';
import { useUserFromSearchWriter } from './useUserSearch';

/**
 * The most people one add takes. The API limits each address to 60 requests a minute, and the
 * searches that found the people count too. Each person costs up to two requests (a user made for
 * someone not signed in, then the add), so ten leaves room for the searches and the reads after.
 */
export const MAX_PEOPLE_PER_ADD = 10;

/**
 * How many picked people are saved at once. This only keeps a few requests open at a time; it does
 * not spread them over the minute, so it does nothing for the rate limit.
 */
export const ADD_BATCH_SIZE = 5;

/** `items` in runs of `size`, in order. */
const inBatches = <T>(items: T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size),
  );

export const personKey = (person: UserSearchUser) => `${person.identityProvider}:${person.subject}`;

export const personName = (person: UserSearchUser) =>
  person.displayName ?? person.email ?? person.username ?? person.subject;

/** A person an earlier try added, and the groups they were last saved with. */
interface AddedPerson {
  membershipId: string;
  groupIds: string[];
}

const sameGroups = (a: string[], b: string[]) =>
  a.length === b.length && a.every((id) => b.includes(id));

/** What an add says when it is done: `addSuccessMany` holds `{count}`. */
export interface AddPickedTexts {
  addSuccess: string;
  addSuccessMany: string;
  addError: string;
}

/** Operations used to save each picked person, update groups on retry, and refresh once after. */
export interface AddPickedOps {
  add: (
    token: string,
    userId: string,
    groupIds: string[],
  ) => Promise<WriteOutcome<{ membershipId: string }>>;
  updateGroups: (
    token: string,
    membershipId: string,
    previousGroupIds: string[],
    nextGroupIds: string[],
  ) => Promise<unknown>;
  /**
   * When true, retries only send newly checked groups (never removing groups checked on an earlier
   * try, which the person may already have held before the add). Default false.
   */
  additive?: boolean;
  refresh: () => Promise<unknown>;
}

/**
 * The people picked in user search to add somewhere, and adding them. Someone who has never signed
 * in has no user; adding them makes one from the directory, which needs the directory's guid for
 * them. From then on `picked` gives them that user, as for someone who has signed in.
 */
export function usePickedPeople(dict: Dictionary, scope: UserSearchScope) {
  const { addNotification } = useNotificationStore();
  const userWriter = useUserFromSearchWriter(scope);

  const [pickedAsFound, setPickedAsFound] = useState<UserSearchUser[]>([]);
  /** Users made for picked people, so trying again after a failed add only adds. */
  const [madeIds, setMadeIds] = useState<Record<string, string>>({});
  /**
   * People added by an earlier try that failed for others. Trying again skips them, or saves the
   * groups now checked if those changed.
   */
  const [addedPeople, setAddedPeople] = useState<Record<string, AddedPerson>>({});

  const picked = useMemo(
    () =>
      pickedAsFound.map((person) => {
        const made = madeIds[personKey(person)];
        return person.sobaUserId || !made ? person : { ...person, sobaUserId: made };
      }),
    [pickedAsFound, madeIds],
  );
  const notSignedIn = picked.filter((person) => !person.sobaUserId);
  const withGuid = notSignedIn.filter((person) => person.guid);
  const withoutGuid = notSignedIn.filter((person) => !person.guid);
  const tooManyPicked = picked.length > MAX_PEOPLE_PER_ADD;
  // With one person picked, messages need not say who; with several, they name whom they mean.
  const severalPicked = picked.length > 1;

  /** The user to add: the picked person's own, or one made for them. */
  const userIdToAdd = async (
    token: string,
    person: UserSearchUser,
    made: Record<string, string>,
  ): Promise<string> => {
    const existing = person.sobaUserId ?? made[personKey(person)];
    if (existing) return existing;
    if (!person.guid) throw new Error('No person to add');
    // The searches are read again once, after the last person is saved.
    const created = await userWriter.create(
      token,
      { identityProvider: person.identityProvider, guid: person.guid },
      { refresh: false },
    );
    if (created.status !== 'applied') throw new Error('The SOBA user was not made');
    made[personKey(person)] = created.value.userId;
    return created.value.userId;
  };

  /**
   * Saves each of `people` (by default everyone picked) not already saved in `groupIds`, in
   * batches, and refreshes once at the end. Each person is saved on their own, so one refusal
   * leaves the others saved.
   *
   * @returns whether every one of them is now saved without failures.
   */
  const addPicked = async (
    token: string,
    groupIds: string[],
    ops: AddPickedOps,
    text: AddPickedTexts,
    people: readonly UserSearchUser[] = picked,
  ) => {
    const made = { ...madeIds };
    const added = { ...addedPeople };
    const failures: { person: UserSearchUser; err: unknown }[] = [];
    // Someone already added in the groups checked has nothing left to save.
    const toSave = people.filter((person) => {
      const earlier = added[personKey(person)];
      if (!earlier) return true;
      if (ops.additive) return groupIds.some((id) => !earlier.groupIds.includes(id));
      return !sameGroups(earlier.groupIds, groupIds);
    });
    const madeBefore = Object.keys(made).length;
    const saveOne = async (person: UserSearchUser): Promise<string> => {
      const earlier = added[personKey(person)];
      if (earlier) {
        await ops.updateGroups(token, earlier.membershipId, earlier.groupIds, groupIds);
        return earlier.membershipId;
      }
      const userId = await userIdToAdd(token, person, made);
      const result = await ops.add(token, userId, groupIds);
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
      ops.refresh(),
      Object.keys(made).length > madeBefore ? userWriter.refresh() : undefined,
    ]);

    let savedNow = 0;
    results.forEach((result, index) => {
      const person = toSave[index];
      if (result.status === 'fulfilled') {
        const earlier = added[personKey(person)];
        const savedGroups =
          ops.additive && earlier ? [...new Set([...earlier.groupIds, ...groupIds])] : groupIds;
        added[personKey(person)] = { membershipId: result.value, groupIds: savedGroups };
        savedNow += 1;
      } else {
        failures.push({ person, err: result.reason });
      }
    });
    setMadeIds(made);
    setAddedPeople(added);

    // Only the people saved by this try: those from an earlier one were already reported.
    if (savedNow > 0) {
      addNotification({
        text:
          savedNow === 1
            ? text.addSuccess
            : fillTemplate(text.addSuccessMany, { count: String(savedNow) }),
        type: 'success',
      });
    }
    for (const { person, err } of failures) {
      const reason = apiErrorMessage(err, dict.apiErrors) ?? text.addError;
      addNotification({
        text: severalPicked ? `${personName(person)}: ${reason}` : reason,
        type: 'error',
        consoleError: err,
      });
    }
    return failures.length === 0;
  };

  return {
    picked,
    setPicked: setPickedAsFound,
    withGuid,
    withoutGuid,
    tooManyPicked,
    severalPicked,
    addPicked,
  };
}
