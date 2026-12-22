import {
  canDeleteSubmissionFile,
  canDownloadSubmissionFile,
  canPrintUnsavedAnswers,
  canReadSubmission,
  canRenderSubmission,
  canUploadSubmissionFile,
  emailCopyStatusOf,
  ownDeleteStatusOf,
  reviseStatusOf,
  isIdentifiedCaller,
  formAccessAllows,
  submittedReadStatusOf,
  SubmissionWorkflowState,
  SubmissionChangeStatus,
  writeStatusOf,
} from '@soba/lib';
import { Permissions } from '../db/codes';
import { getPublicUser } from './publicUser';
import { isConfirmationScreenAvailable } from '../../features/form-settings/confirmation/availability';
import {
  hasFormSubmitAccess,
  type CallerIdentity,
  type FormAccessTarget,
} from '../db/repos/formSubmitAccessRepo';
import {
  findSubmitterSubmission,
  type SubmitterSubmission,
} from '../db/repos/submitterSubmissionRepo';
import { validate } from './submissionAccessToken';

/** What a caller does through submit mode. Design-mode routes do not use this policy. */
export const SubmitterOperation = {
  /** Open a new submission on a form. */
  open: 'open',
  /** Read an existing submission: confirmation, data, schema, fill bundle. */
  read: 'read',
  /** Download a file attached to a submission: signed-in caller with a read grant. */
  download: 'download',
  /** Save or submit. */
  write: 'write',
  /** Upload a file to a submission still in progress. */
  upload: 'upload',
  /** Delete a file: a write while in progress, the form's update permission once submitted. */
  deleteFile: 'deleteFile',
  /** Render a document from a submission with a stored template: print, template list. */
  render: 'render',
  /** Render answers not saved yet with a stored template. */
  printUnsaved: 'printUnsaved',
  /** Delete the caller's own submission; the lifecycle limits it to one not yet submitted. */
  delete: 'delete',
  /** Send the caller's own submitted submission back to revise. */
  revise: 'revise',
  /** Email the caller a copy of a submitted submission's confirmation. */
  emailCopy: 'emailCopy',
} as const;
export type SubmitterOperationCode = (typeof SubmitterOperation)[keyof typeof SubmitterOperation];

export type SubmissionReadOperation = 'confirmation' | 'data' | 'schema' | 'fill' | 'render';

/** The form an operation is on and, once one exists, the submission. */
export interface SubmitterAccessTarget extends FormAccessTarget {
  submissionId?: string;
}

export interface SubmissionReadOptions {
  token?: string;
  operation: SubmissionReadOperation;
}

/** An operation on an existing submission. */
export type SubmissionOperationCode = Exclude<SubmitterOperationCode, 'open'>;

const SUBMISSION_RULES: Record<
  SubmissionOperationCode,
  (loaded: SubmitterSubmission, caller: CallerIdentity) => boolean
> = {
  read: ({ access }) => canReadSubmission(access),
  download: ({ access }, caller) => canDownloadSubmissionFile(access, caller),
  // Closed for an anonymous caller once submitted; a signed-in late write is held as pending.
  write: ({ access, form }, caller) =>
    writeStatusOf(access, form, caller).status === SubmissionChangeStatus.allowed,
  upload: ({ access, form }, caller) => canUploadSubmissionFile(access, form, caller),
  deleteFile: ({ access, form }, caller) => canDeleteSubmissionFile(access, form, caller),
  render: ({ access, form }, caller) => canRenderSubmission(access, form, caller),
  printUnsaved: ({ access, form }, caller) => canPrintUnsavedAnswers(access, form, caller),
  // The signed-in owner, whatever the state; the delete itself refuses a submitted submission.
  delete: ({ access }, caller) =>
    ownDeleteStatusOf(access, caller).status !== SubmissionChangeStatus.denied,
  // Refused only for the caller; the revise itself refuses a submission already taken up.
  revise: ({ access, form }, caller) =>
    reviseStatusOf(access, form, caller).status !== SubmissionChangeStatus.denied,
  // Refused only for the caller or the form's setting; the copy itself refuses an unsubmitted one.
  emailCopy: ({ access, form }) =>
    emailCopyStatusOf(access, form).status !== SubmissionChangeStatus.denied,
};

/** The one read of a submission for the caller; null when it is not live or there is no actor. */
export const findSubmissionForCaller = async (
  submissionId: string,
  caller: CallerIdentity,
): Promise<SubmitterSubmission | null> =>
  caller.actorId
    ? findSubmitterSubmission({ submissionId, actorId: caller.actorId, idpCode: caller.idpCode })
    : null;

/** Whether the read allows the operation, by its @soba/lib rule. */
export const allowsSubmitterOperation = (
  operation: SubmissionOperationCode,
  loaded: SubmitterSubmission,
  caller: CallerIdentity,
): boolean => SUBMISSION_RULES[operation](loaded, caller);

/**
 * Whether the caller may perform a submit-mode operation on the target, by the rules the routes
 * decide with. An operation on a submission needs it, its form and its version live. Open checks the
 * form's submit permission only, not its published version.
 */
export const isSubmitterAllowed = async (
  operation: SubmitterOperationCode,
  target: SubmitterAccessTarget,
  caller: CallerIdentity,
): Promise<boolean> => {
  if (operation === SubmitterOperation.open) {
    return hasFormSubmitAccess(target, caller, Permissions.submission_create);
  }
  if (!target.submissionId) return false;
  const loaded = await findSubmissionForCaller(target.submissionId, caller);
  if (
    loaded &&
    (operation === SubmitterOperation.read || operation === SubmitterOperation.render)
  ) {
    return (
      await checkSubmissionReadAccess(loaded, caller, {
        operation: operation === SubmitterOperation.read ? 'confirmation' : 'render',
      })
    ).allowed;
  }
  return !!loaded && allowsSubmitterOperation(operation, loaded, caller);
};

type SubmissionReadAccessDecision = {
  allowed: boolean;
  status: 200 | 401 | 404;
  tokenValid: boolean;
};

const sharingIsEnabled = async (
  loaded: SubmitterSubmission,
  tokenValid: boolean,
  signedInWithGrant: boolean,
  submittedByPublicUser: boolean,
): Promise<boolean> => {
  if (
    tokenValid ||
    signedInWithGrant ||
    !submittedByPublicUser ||
    !loaded.form.allowSubmissionUrlSharing
  ) {
    return false;
  }
  return isConfirmationScreenAvailable({
    workspaceId: loaded.submission.workspaceId,
    formId: loaded.submission.formId,
  });
};

const submittedByPublicUser = async (
  loaded: SubmitterSubmission,
  signedInWithGrant: boolean,
): Promise<boolean> => {
  const publicUser = signedInWithGrant ? undefined : await getPublicUser();
  return loaded.submission.submittedBy === publicUser?.id;
};

const submittedOperationAllowed = (
  loaded: SubmitterSubmission,
  caller: CallerIdentity,
  operation: SubmissionReadOperation,
  tokenValid: boolean,
): boolean => {
  if (operation === 'confirmation') return true;
  const ownRead = !tokenValid && isIdentifiedCaller(caller) && loaded.access.role !== null;
  if (operation === 'render') {
    return (
      (ownRead || loaded.form.allowSubmitterPrint) &&
      formAccessAllows(loaded.form, caller, Permissions.document_template_read)
    );
  }
  if (!ownRead && !loaded.form.showSubmissionAnswers) return false;
  if (operation === 'fill' && loaded.access.role === null) return false;
  return true;
};

export const checkSubmissionReadAccess = async (
  loaded: SubmitterSubmission,
  caller: CallerIdentity,
  options: SubmissionReadOptions,
): Promise<SubmissionReadAccessDecision> => {
  const { token, operation } = options;

  const tokenProvided = token !== undefined;
  const tokenValid =
    token !== undefined && !!caller.actorId
      ? validate(token, loaded.submission.id, caller.actorId)
      : false;

  // existing submissions that aren't submitted retain grant based access
  if (loaded.access.workflowState !== SubmissionWorkflowState.submitted) {
    const allowed =
      operation === 'render'
        ? canRenderSubmission(loaded.access, loaded.form, caller)
        : canReadSubmission(loaded.access);

    return {
      allowed,
      status: allowed ? 200 : 404,
      tokenValid,
    };
  }

  if (tokenProvided && !tokenValid) {
    return { allowed: false, status: 404, tokenValid };
  }

  const signedInWithGrant = isIdentifiedCaller(caller) && loaded.access.role !== null;
  const submittedByPublic = await submittedByPublicUser(loaded, signedInWithGrant);
  const sharingEnabled = await sharingIsEnabled(
    loaded,
    tokenValid,
    signedInWithGrant,
    submittedByPublic,
  );

  const status = submittedReadStatusOf(
    {
      role: loaded.access.role,
      workflowState: loaded.access.workflowState,
      submittedByPublicUser: submittedByPublic,
      tokenProvided,
      tokenValid,
      sharingEnabled: sharingEnabled && loaded.form.allowSubmissionUrlSharing,
    },
    caller,
  );

  if (status !== 200) {
    return { allowed: false, status, tokenValid };
  }

  if (!submittedOperationAllowed(loaded, caller, operation, tokenValid)) {
    return { allowed: false, status: 404, tokenValid };
  }
  return { allowed: true, status: 200, tokenValid };
};
