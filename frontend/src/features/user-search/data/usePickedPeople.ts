'use client';

import { useState } from 'react';
import { useNotificationStore } from '@/lib/hooks/useNotificationStore';
import { apiErrorMessage } from '@/src/shared/api/dataError';
import type { Dictionary } from '@/src/types/dictionary';
import type { UserSearchScope, UserSearchUser } from '@/src/types/userSearch';
import { useUserFromSearchWriter } from './useUserSearch';

export const personKey = (person: UserSearchUser) => `${person.identityProvider}:${person.subject}`;

export const personName = (person: UserSearchUser) =>
  person.displayName ?? person.email ?? person.username ?? person.subject;

/** What an add says when it is done: `addSuccessMany` holds `{count}`. */
export interface AddPickedTexts {
  addSuccess: string;
  addSuccessMany: string;
  addError: string;
}

/** Gives one person, by their SOBA user id, access to whatever the form adds them to. */
export type AddOne = (token: string, userId: string) => Promise<unknown>;

/**
 * The people picked in user search to add somewhere, and adding them. Someone who has never signed
 * in has no user; adding them makes one from the directory, which needs the directory's guid for
 * them.
 */
export function usePickedPeople(dict: Dictionary, scope: UserSearchScope) {
  const { addNotification } = useNotificationStore();
  const userWriter = useUserFromSearchWriter(scope);

  const [picked, setPicked] = useState<UserSearchUser[]>([]);
  /** Users made for picked people, so trying again after a failed add only adds. */
  const [madeIds, setMadeIds] = useState<Record<string, string>>({});
  /** People added by an earlier try that failed for others; trying again skips them. */
  const [addedKeys, setAddedKeys] = useState<string[]>([]);

  const notSignedIn = picked.filter((person) => !(person.sobaUserId ?? madeIds[personKey(person)]));
  const withGuid = notSignedIn.filter((person) => person.guid);
  const withoutGuid = notSignedIn.filter((person) => !person.guid);
  // One person keeps the singular wording; several are named.
  const single = picked.length === 1;

  /** The user to add: the picked person's own, or one made for them. */
  const userIdToAdd = async (
    token: string,
    person: UserSearchUser,
    made: Record<string, string>,
  ): Promise<string> => {
    const existing = person.sobaUserId ?? made[personKey(person)];
    if (existing) return existing;
    if (!person.guid) throw new Error('No person to add');
    const created = await userWriter.create(token, {
      identityProvider: person.identityProvider,
      guid: person.guid,
    });
    if (created.status !== 'applied') throw new Error('The SOBA user was not made');
    made[personKey(person)] = created.value.userId;
    return created.value.userId;
  };

  /**
   * Adds each picked person not added by an earlier try, and says how it went. Each is added on
   * their own, so one refusal leaves the others added. A refusal's own reason, such as a person who
   * already has access, is shown; anything else is generic.
   *
   * @returns whether everyone picked is now added.
   */
  const addPicked = async (token: string, addOne: AddOne, text: AddPickedTexts) => {
    const made = { ...madeIds };
    const added = [...addedKeys];
    const failures: { person: UserSearchUser; err: unknown }[] = [];
    const toAdd = picked.filter((person) => !added.includes(personKey(person)));
    const results = await Promise.allSettled(
      toAdd.map(async (person) => addOne(token, await userIdToAdd(token, person, made))),
    );
    results.forEach((result, index) => {
      const person = toAdd[index];
      if (result.status === 'fulfilled') added.push(personKey(person));
      else failures.push({ person, err: result.reason });
    });
    setMadeIds(made);
    setAddedKeys(added);

    const addedNow = picked.filter((person) => added.includes(personKey(person))).length;
    if (addedNow > 0) {
      addNotification({
        text:
          addedNow === 1
            ? text.addSuccess
            : text.addSuccessMany.replace('{count}', String(addedNow)),
        type: 'success',
      });
    }
    for (const { person, err } of failures) {
      const reason = apiErrorMessage(err, dict.apiErrors) ?? text.addError;
      addNotification({
        text: single ? reason : `${personName(person)}: ${reason}`,
        type: 'error',
        consoleError: err,
      });
    }
    return failures.length === 0;
  };

  return { picked, setPicked, withGuid, withoutGuid, single, addPicked };
}
