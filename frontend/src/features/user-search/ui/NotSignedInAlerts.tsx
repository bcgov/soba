'use client';

import { InlineAlert } from '@bcgov/design-system-react-components';
import type { Dictionary } from '@/src/types/dictionary';
import type { UserSearchUser } from '@/src/types/userSearch';
import { personName } from '../data/usePickedPeople';

export interface NotSignedInAlertsProps {
  dict: Dictionary;
  /** Picked people who have not signed in, whom adding makes a user for. */
  withGuid: UserSearchUser[];
  /** Picked people who have not signed in and have no directory guid, so cannot be added. */
  withoutGuid: UserSearchUser[];
  /** Whether one person is picked, which keeps the wording singular and names no one. */
  single: boolean;
  /** Starts each alert's test id, as in `${testIdPrefix}-not-signed-in`. */
  testIdPrefix: string;
}

/** Says which picked people have never signed in, and whether they can be added anyway. */
export function NotSignedInAlerts({
  dict,
  withGuid,
  withoutGuid,
  single,
  testIdPrefix,
}: Readonly<NotSignedInAlertsProps>) {
  const t = dict.workspaces.access;
  const names = (people: UserSearchUser[]) => people.map(personName).join(', ');

  return (
    <>
      {withGuid.length > 0 && (
        <InlineAlert
          title={t.notSignedInTitle}
          description={
            single ? t.notSignedIn : t.notSignedInMany.replace('{names}', names(withGuid))
          }
          variant="info"
          data-testid={`${testIdPrefix}-not-signed-in`}
        />
      )}
      {withoutGuid.length > 0 && (
        <InlineAlert
          title={t.notSignedInTitle}
          description={
            single
              ? t.notSignedInNoId
              : t.notSignedInNoIdMany.replace('{names}', names(withoutGuid))
          }
          variant="info"
          data-testid={`${testIdPrefix}-not-signed-in-no-id`}
        />
      )}
    </>
  );
}
