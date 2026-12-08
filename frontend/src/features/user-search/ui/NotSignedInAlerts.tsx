'use client';

import { InlineAlert } from '@bcgov/design-system-react-components';
import { fillTemplate } from '@/src/shared/util/stringUtils';
import type { Dictionary } from '@/src/types/dictionary';
import type { UserSearchUser } from '@/src/types/userSearch';
import { MAX_PEOPLE_PER_ADD, personName } from '../data/usePickedPeople';

export interface NotSignedInAlertsProps {
  dict: Dictionary;
  /** Picked people who have not signed in, whom adding makes a user for. */
  withGuid: UserSearchUser[];
  /** Picked people who have not signed in and have no directory guid, so cannot be added. */
  withoutGuid: UserSearchUser[];
  /** Whether more than one person is picked, so alerts name whom they refer to. */
  severalPicked: boolean;
  /** Whether more than MAX_PEOPLE_PER_ADD people are picked. */
  tooManyPicked?: boolean;
  /** Starts each alert's test id, as in `${testIdPrefix}-not-signed-in`. */
  testIdPrefix: string;
}

/**
 * Alerts about the people picked: whether too many are picked, which have never signed in, and
 * whether they can be added anyway.
 */
export function NotSignedInAlerts({
  dict,
  withGuid,
  withoutGuid,
  severalPicked,
  tooManyPicked = false,
  testIdPrefix,
}: Readonly<NotSignedInAlertsProps>) {
  const t = dict.workspaces.access;

  const alertText = (
    people: UserSearchUser[],
    wording: { unnamed: string; one: string; many: string },
  ) => {
    if (!severalPicked) return wording.unnamed;
    if (people.length === 1) return fillTemplate(wording.one, { name: personName(people[0]) });
    return fillTemplate(wording.many, { names: people.map(personName).join(', ') });
  };

  return (
    <>
      {tooManyPicked && (
        <InlineAlert
          title={t.tooManyPickedTitle}
          description={fillTemplate(t.tooManyPicked, { max: String(MAX_PEOPLE_PER_ADD) })}
          variant="warning"
          data-testid={`${testIdPrefix}-too-many`}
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
          data-testid={`${testIdPrefix}-not-signed-in`}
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
          data-testid={`${testIdPrefix}-not-signed-in-no-id`}
        />
      )}
    </>
  );
}
