import {
  NoSubmitterEmailReasons,
  type NoSubmitterEmailReason,
  type SubmissionReviewUser,
} from '@soba/lib';
import { findOtherSubmitters } from '../../core/db/repos/submissionReviewRepo';

/** The submitters a change emails, or why it emails none of them. */
export type SubmitterRecipients =
  | { recipients: Array<SubmissionReviewUser & { email: string }>; noEmailReason: null }
  | { recipients: []; noEmailReason: NoSubmitterEmailReason };

const hasEmail = (user: SubmissionReviewUser): user is SubmissionReviewUser & { email: string } =>
  !!user.email;

/**
 * Who a change made by `changedBy` emails among the submission's submitters, one per address. The
 * status email job sends to these, and the status panel names them before the change is made.
 */
export const submitterRecipientsOf = async (
  submissionId: string,
  changedBy: string | null,
): Promise<SubmitterRecipients> => {
  // No one is emailed about a change they made themselves.
  const others = await findOtherSubmitters(submissionId, changedBy);
  if (others.length === 0) {
    return { recipients: [], noEmailReason: NoSubmitterEmailReasons.ownChange };
  }
  // The first submitter with an address names it.
  const byAddress = new Map<string, SubmissionReviewUser & { email: string }>();
  for (const user of others.filter(hasEmail)) {
    if (!byAddress.has(user.email)) byAddress.set(user.email, user);
  }
  if (byAddress.size === 0) {
    return { recipients: [], noEmailReason: NoSubmitterEmailReasons.noAddress };
  }
  return { recipients: [...byAddress.values()], noEmailReason: null };
};
