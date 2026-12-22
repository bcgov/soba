'use client';

import { InlineAlert } from '@bcgov/design-system-react-components';
import { messageForDataError } from '@/src/shared/api/dataError';
import { useAuthErrorDefaults } from '@/src/shared/api/useDataErrorNotice';
import { fillTemplate } from '@/src/shared/util/stringUtils';
import type { PickedMembers } from '../data/usePickedMembers';

export interface PickedMembersAlertsProps {
  picks: PickedMembers;
  /** Whether the form edits the one member picked, rather than adding the others. */
  editing: boolean;
  /** `existingMany` holds `{names}`. */
  texts: {
    existingTitle: string;
    existingOne: string;
    existingMany: string;
    existingLoadError: string;
    unnamed: string;
  };
  /** Starts each alert's test id, as in `${testIdPrefix}-existing`. */
  testIdPrefix: string;
}

/** Which picked people are already in the workspace, or that checking failed. */
export function PickedMembersAlerts({
  picks,
  editing,
  texts,
  testIdPrefix,
}: Readonly<PickedMembersAlertsProps>) {
  const authDefaults = useAuthErrorDefaults();

  if (picks.error) {
    return (
      <InlineAlert
        description={messageForDataError(picks.error, {
          ...authDefaults,
          failed: texts.existingLoadError,
        })}
        variant="danger"
        data-testid={`${testIdPrefix}-existing-error`}
      />
    );
  }
  if (picks.existing.length === 0) return null;
  const names = picks.existing.map((member) => member.displayLabel ?? texts.unnamed).join(', ');
  return (
    <InlineAlert
      title={texts.existingTitle}
      description={editing ? texts.existingOne : fillTemplate(texts.existingMany, { names })}
      variant="info"
      data-testid={`${testIdPrefix}-existing`}
    />
  );
}
