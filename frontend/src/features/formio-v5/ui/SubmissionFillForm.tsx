'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { FormType, Submission } from '@formio/react';
import { Button, InlineAlert } from '@bcgov/design-system-react-components';
import type { ApiErrorCode } from '@soba/lib';
import { normalizeFormioRenderError } from '@/src/features/formio-v5/normalizeFormioRenderError';
import { FormioV5FormRenderErrorBoundary } from '@/src/features/formio-v5/ui/FormioV5FormRenderErrorBoundary';
import { DynamicForm } from '@/src/features/formio-v5/ui/DynamicForm';
import { fillFormOptions } from '@/src/features/formio-v5/fillFormOptions';
import { withFilesUploadOnly } from '@/src/features/formio-v5/filesUploadOnly';
import {
  storeSubmissionToken,
  clearSubmissionToken,
} from '@/src/features/confirmation-screen/tokenStorage';
import { useUnsavedEdits } from '@/src/features/formio-v5/ui/useUnsavedEdits';
import {
  BLOCKED_REASON,
  useFillWriter,
  type SaveStatus,
} from '@/src/features/formio-v5/data/useFillWriter';
import {
  clearActiveSubmission,
  setActiveOpener,
  setActiveSubmission,
} from '@/src/features/formio-v5/activeSubmission';
import {
  isFormUpdated,
  type OpenedSubmission,
} from '@/src/features/formio-v5/data/useSubmissionOpener';
import { useNotificationStore } from '@/lib/hooks/useNotificationStore';
import { apiErrorMessage, isNetworkError, isOutcomeUnknown } from '@/src/shared/api/dataError';
import { useFormatTime } from '@/src/shared/hooks/useFormatLongDate';
import { useSubmitterPrint } from '@/src/features/templates/data/useSubmissionPrint';
import { printBaseName } from '@/src/features/templates/printFileName';
import { PrintMarks } from '@/src/features/templates/ui/PrintMarks';
import { PrintSubmissionButton } from '@/src/features/templates/ui/PrintSubmissionButton';
import { MyFormSubmissionsLink } from '@/src/features/formio-v5/ui/MyFormSubmissionsLink';
import { LeaveGuard } from '@/src/components/LeaveGuard';
import { usePageHeading } from '@/src/components/PageHeader';
import { StickyToolbar } from '@/src/components/StickyToolbar';
import type {
  SubmitFillBundle,
  SubmitFormVersionSchemaResponse,
  SubmitterForm,
} from '@/src/types/forms';
import { SubmissionWorkflowState, type SubmissionWriteResponse } from '@/src/types/submissions';
import { PrintStatus, type PrintStatusCode } from '@/src/types/templates';
import styles from './SubmissionFillForm.module.css';

export type FillLabels = {
  loading: string;
  loadError: string;
  rendererError: string;
  submitSuccess: string;
  sessionExpired: string;
  readOnly: string;
  saveDraft: string;
  savingDraft: string;
  /** "{time}" is replaced with the time of day. */
  savedAt: string;
  notSaved: string;
  /** A save that got a server failure or no response, so it may have landed. */
  notConfirmed: string;
  offline: string;
  heldSave: string;
  heldSubmit: string;
  reloadLatest: string;
  saveMine: string;
  submitMine: string;
  alreadySubmitted: string;
  requestFailed: string;
  formUpdated: string;
  continueUpdated: string;
  /** The link to the filler's drafts and submissions of this form. */
  mySubmissions: string;
  version: string;
  errors: Record<ApiErrorCode, string>;
};

/** One loaded bundle and what the caller may do with it. */
export type FillView = {
  snapshot: SubmitFillBundle;
  canWrite: boolean;
  canSaveDraft: boolean;
  /** Form.io options for the BCGovFile component. */
  fileOption: Record<string, unknown>;
  /** The page's session, which every write goes out as. */
  signedIn: boolean;
  /** Opens a submission not opened yet, from the version this view shows. */
  open?: () => Promise<OpenedSubmission>;
};

/** A newer version of the form, with its facts as read with it. */
type NewerVersion = {
  version: SubmitFormVersionSchemaResponse;
  form: SubmitterForm;
};

/** A newer version to move a submission not opened yet to, with the answers typed so far. */
export type FormUpdate = NewerVersion & {
  data: Record<string, unknown>;
};

type FormInstance = {
  emit: (event: string, ...args: unknown[]) => void;
  submit: () => Promise<unknown>;
  setSubmission: (submission: { data: Record<string, unknown> }) => Promise<unknown>;
  submission: { data?: Record<string, unknown> };
  /** Form.io's blur, scheduled to run a moment after a field loses focus. */
  pendingBlur?: { cancel?: () => void } | null;
};

/** What a browser print of the form says about the answers on it. */
const printStatusOf = (
  opened: boolean,
  unsaved: boolean,
  workflowState: string,
): PrintStatusCode => {
  if (!opened || unsaved) return PrintStatus.unsaved;
  return workflowState === SubmissionWorkflowState.submitted
    ? PrintStatus.submitted
    : PrintStatus.draft;
};

/**
 * Fills one loaded bundle of a submission: saves drafts and submits. A submission not opened yet is
 * opened by its first write or upload, through the view's `open`. It reads its view once, when it
 * mounts, so a re-render with a new bundle object never reaches Form.io; showing a newly loaded
 * bundle mounts a new form.
 */
export function SubmissionFillForm({
  submissionId,
  submissionPath,
  view,
  labels,
  onReload,
  onFormUpdated,
}: Readonly<{
  submissionId: string;
  /** The submission's read-only view, for a submitted record. */
  submissionPath: string;
  view: FillView;
  labels: FillLabels;
  /** Loads the latest bundle and mounts a new form on it. */
  onReload: () => Promise<void>;
  /** Moves a submission not opened yet to a newer version of the form. */
  onFormUpdated?: (update: FormUpdate) => void;
}>) {
  const [{ snapshot, canWrite, canSaveDraft, fileOption, signedIn, open }] = useState(view);
  const { addNotification } = useNotificationStore();
  const router = useRouter();
  // An open can land on a newer version that renders the same, without remounting the form.
  const [versionNo, setVersionNo] = useState(snapshot.versionNo);
  const openShown = useMemo(
    () =>
      open &&
      (async () => {
        const opened = await open();
        setVersionNo(opened.versionNo);
        return opened.head;
      }),
    [open],
  );
  const writer = useFillWriter(submissionId, {
    headRevisionId: snapshot.headRevisionId,
    signedIn,
    open: openShown,
  });
  const { busy, held, opened, save: saveStatus } = writer.status;
  const formatTime = useFormatTime();
  usePageHeading({ heading: snapshot.form.name });

  const [renderError, setRenderError] = useState<string | null>(null);
  // A newer version of the form, found by an open; the filler moves over to it.
  const [updated, setUpdated] = useState<NewerVersion | null>(null);
  // The live Form.io webform: a save reads its answers, "Submit my version" submits it, and a failed
  // submit must emit on it or its button spins forever.
  const formInstanceRef = useRef<FormInstance | null>(null);
  // True once the loaded answers are in the webform.
  const [formReady, setFormReady] = useState(false);
  // True once a submit is applied, whether navigating or showing the local confirmation.
  const submitted = useRef(false);
  const [submittedWithoutToken, setSubmittedWithoutToken] = useState(false);

  const { unsaved, edited, isUnsaved, beginSave, onFormChange, formProps } = useUnsavedEdits({
    canWrite,
    // Answers carried to a newer version of the form come with no head: nothing of them is saved.
    nothingSaved: snapshot.content === null || snapshot.headRevisionId === null,
    carried: snapshot.content !== null && snapshot.headRevisionId === null,
  });
  // Sent only while unsaved: without them the server prints the saved answers.
  const answers = useCallback(
    () => (isUnsaved() ? formInstanceRef.current?.submission.data : undefined),
    [isUnsaved],
  );
  const print = useSubmitterPrint(submissionId, { opened, answers });

  // A field that loses focus as the form unmounts, as when a click mounts a new one, leaves Form.io
  // a blur to run a moment later on the destroyed webform, where it throws.
  useEffect(() => {
    const instance = formInstanceRef;
    return () => instance.current?.pendingBlur?.cancel?.();
  }, []);

  // Expose the submission being filled, its session and, while it is not opened yet, how to open it,
  // to the CHEFS upload provider; clear it when leaving so a stale id can't tag an unrelated upload
  // (e.g. a designer preview).
  const { ensureOpened } = writer;
  useEffect(() => {
    setActiveSubmission({ submissionId, signedIn });
    setActiveOpener(
      open
        ? () =>
            ensureOpened().catch((err: unknown) => {
              if (isFormUpdated(err)) setUpdated({ version: err.version, form: err.form });
              throw err;
            })
        : null,
    );
    return () => clearActiveSubmission();
  }, [submissionId, signedIn, open, ensureOpened]);

  const schema = useMemo(() => {
    const raw = snapshot.schema as FormType;
    return signedIn ? raw : withFilesUploadOnly(raw);
  }, [snapshot, signedIn]);
  // Built from the snapshot, so they keep their identity for the life of the form: Form.io resets
  // typed answers when its submission prop changes.
  const submissionProp = useMemo(
    () => ({ data: (snapshot.content?.data ?? {}) as Submission['data'] }),
    [snapshot],
  );
  const formOptions = useMemo(
    () => fillFormOptions({ canWrite, fileOption, submissionId }),
    [canWrite, fileOption, submissionId],
  );

  // @formio/react applies the submission prop only after this callback, and Form.io applies it
  // asynchronously, so the loaded answers are set here and saving waits for them.
  const onFormReady = useCallback(
    (instance: FormInstance) => {
      formInstanceRef.current = instance;
      void instance.setSubmission(submissionProp).then(() => setFormReady(true));
    },
    [submissionProp],
  );

  // Submitted elsewhere, so there is nothing left to fill.
  const leaveClosed = () => {
    addNotification({ text: labels.alreadySubmitted, type: 'warning' });
    router.replace(submissionPath);
  };

  const errorMessage = (err: unknown) => {
    if (isNetworkError(err)) return labels.offline;
    return (
      apiErrorMessage(err, labels.errors, labels.requestFailed) ??
      normalizeFormioRenderError(err, labels.rendererError, labels.sessionExpired)
    );
  };
  const writeError = (err: unknown) => setRenderError(errorMessage(err));

  const saveStatusText = (status: SaveStatus): string => {
    switch (status.state) {
      case 'idle':
        return '';
      case 'saving':
        return labels.savingDraft;
      case 'saved':
        return labels.savedAt.replace('{time}', formatTime(status.at.toISOString()));
      case 'held':
        return labels.notSaved;
      case 'failed': {
        // The notice says why, and what to do.
        if (isFormUpdated(status.cause)) return labels.notSaved;
        const prefix = isOutcomeUnknown(status.cause) ? labels.notConfirmed : labels.notSaved;
        return `${prefix} ${errorMessage(status.cause)}`;
      }
    }
  };

  // Releases Form.io's submit button without its success state.
  const releaseSubmit = (message = '') => formInstanceRef.current?.emit('submitError', message);

  // Saves the answers as they are, without Form.io's validation. The status line reports the result,
  // a failure included.
  const saveDraft = async () => {
    const instance = formReady ? formInstanceRef.current : null;
    if (!instance || !writer.hasBase()) return;
    setRenderError(null);
    const saveApplied = beginSave();
    const outcome = await writer.save(instance.submission.data ?? {}).catch((err: unknown) => {
      if (isFormUpdated(err)) setUpdated({ version: err.version, form: err.form });
      return null;
    });
    if (outcome?.status === 'applied') saveApplied();
    if (outcome?.status === 'held' && outcome.reason === 'closed') leaveClosed();
  };

  const finishSubmit = (value: SubmissionWriteResponse, submission: Submission) => {
    submitted.current = true;
    flushSync(() => beginSave()());
    clearSubmissionToken(submissionId);
    if (value.submissionAccessToken && value.expiresAt) {
      storeSubmissionToken(submissionId, {
        token: value.submissionAccessToken,
        expiresAt: value.expiresAt,
      });
    }
    // Lets BCGovFile forget the browser's records of the files this submission now holds.
    formInstanceRef.current?.emit('submitDone', submission);
    if (value.submissionAccessToken && value.expiresAt) {
      addNotification({ text: labels.submitSuccess, type: 'success' });
      // Replace, so Back does not return to the fill page of a submitted record.
      router.replace(`${submissionPath}/success`);
    } else {
      // The response doesn't say whether the form allows showing its confirmation ID.
      setSubmittedWithoutToken(true);
    }
  };

  const submitForm = async (submission: Submission) => {
    // Form.io's button takes submitDone as leave to submit again, even after a successful submit.
    if (submitted.current) return;
    if (!writer.hasBase()) {
      setRenderError(labels.loadError);
      releaseSubmit();
      return;
    }
    try {
      const outcome = await writer.submit((submission?.data ?? {}) as Record<string, unknown>);
      switch (outcome.status) {
        case 'applied':
          finishSubmit(outcome.value, submission);
          break;
        case 'held':
          // A blocked submit sent nothing, so a message on screen still stands.
          if (outcome.reason === 'closed') leaveClosed();
          else if (outcome.reason !== BLOCKED_REASON) setRenderError(null);
          releaseSubmit();
          break;
        case 'queued':
          releaseSubmit();
          break;
      }
    } catch (err) {
      if (isFormUpdated(err)) {
        setUpdated({ version: err.version, form: err.form });
        releaseSubmit();
        return;
      }
      writeError(err);
      releaseSubmit(labels.rendererError);
    }
  };

  // Mounts the newer version with the answers typed so far; nothing is sent until the filler writes.
  const continueUpdated = () => {
    if (!updated) return;
    onFormUpdated?.({ ...updated, data: formInstanceRef.current?.submission.data ?? {} });
  };

  // Discards the typed answers: the container mounts a new form on the latest bundle, which restores
  // the files kept in the browser. Deleting them here would drop any the latest version still holds.
  const reloadLatest = () => writer.discardMine(onReload);

  // Writes the typed answers over the current head. A submit goes through Form.io again, so an
  // invalid form shows its field errors and never reaches submitForm.
  const writeMine = async () => {
    const kept = await writer.keepMine();
    if (kept === 'closed') {
      leaveClosed();
    } else if (kept === 'save') {
      await saveDraft();
    } else if (kept === 'submit') {
      await formInstanceRef.current?.submit().catch(() => undefined);
    }
  };

  const printStatus = printStatusOf(opened, unsaved, snapshot.workflowState);
  const printButton = (
    <PrintSubmissionButton
      print={print}
      status={printStatus}
      baseName={printBaseName({
        id: submissionId,
        formName: snapshot.form.name,
        confirmationCode: null,
      })}
    />
  );

  if (submittedWithoutToken) {
    return (
      <InlineAlert
        variant="success"
        role="status"
        title={labels.submitSuccess}
        data-testid="submission-fill-success"
      />
    );
  }

  // Signed in only: every anonymous filler shares one user, whose submissions are not theirs.
  const mySubmissionsLink = signedIn ? (
    <MyFormSubmissionsLink formId={snapshot.form.id} label={labels.mySubmissions} />
  ) : null;

  return (
    <>
      <LeaveGuard active={edited} />
      <PrintMarks status={printStatus} />
      <div className={styles.notices}>
        <div className={styles.version} data-testid="submission-fill-version">
          {labels.version}: {versionNo}
        </div>
        {canWrite ? null : (
          <InlineAlert variant="info" data-testid="submission-fill-readonly">
            {labels.readOnly}
          </InlineAlert>
        )}
      </div>
      {/* Saving, and the notices about a write, stay in view on a long form. */}
      <StickyToolbar
        data-testid="submission-fill-toolbar"
        actionsTestId={canSaveDraft ? 'submission-fill-actions' : undefined}
        end={
          <div className={styles.links}>
            {mySubmissionsLink}
            {printButton}
          </div>
        }
        notices={
          <>
            {renderError ? (
              <InlineAlert variant="danger" role="alert" data-testid="submission-fill-render-error">
                {renderError}
              </InlineAlert>
            ) : null}
            {updated ? (
              <InlineAlert
                variant="warning"
                title={labels.formUpdated}
                role="status"
                data-testid="submission-fill-form-updated"
                buttons={
                  <Button
                    size="small"
                    variant="primary"
                    onPress={continueUpdated}
                    data-testid="submission-fill-continue-updated"
                  >
                    {labels.continueUpdated}
                  </Button>
                }
              />
            ) : null}
            {held ? (
              <InlineAlert
                variant="warning"
                // BCDS names the alert from `title`; without it the notice has no accessible name.
                title={held === 'save' ? labels.heldSave : labels.heldSubmit}
                role="status"
                data-testid="submission-fill-held"
                buttons={
                  <>
                    <Button
                      size="small"
                      variant="secondary"
                      onPress={() => {
                        reloadLatest().catch(writeError);
                      }}
                      isDisabled={busy !== null}
                      data-testid="submission-fill-reload-latest"
                    >
                      {labels.reloadLatest}
                    </Button>
                    <Button
                      size="small"
                      variant="primary"
                      onPress={() => {
                        writeMine().catch(writeError);
                      }}
                      isDisabled={busy !== null}
                      data-testid="submission-fill-write-mine"
                    >
                      {held === 'save' ? labels.saveMine : labels.submitMine}
                    </Button>
                  </>
                }
              />
            ) : null}
          </>
        }
      >
        {canSaveDraft ? (
          <>
            <Button
              variant="secondary"
              onPress={() => {
                saveDraft().catch(writeError);
              }}
              isDisabled={!formReady || busy !== null || held !== null || updated !== null}
              data-testid="submission-fill-save-draft"
            >
              {labels.saveDraft}
            </Button>
            <output data-testid="submission-fill-save-status">{saveStatusText(saveStatus)}</output>
          </>
        ) : null}
      </StickyToolbar>
      <FormioV5FormRenderErrorBoundary
        fallback={
          <InlineAlert variant="danger" role="alert">
            {labels.rendererError}
          </InlineAlert>
        }
      >
        <div
          className="formio-v5-chrome"
          data-soba-formio-chrome
          data-testid="submission-fill"
          {...formProps}
        >
          <DynamicForm
            className="formio-v5-form-root"
            src=""
            form={schema}
            submission={submissionProp}
            options={formOptions}
            onFormReady={onFormReady}
            onChange={onFormChange}
            onError={(err) => {
              setRenderError(
                normalizeFormioRenderError(err, labels.loadError, labels.sessionExpired),
              );
            }}
            onSubmit={submitForm}
          />
        </div>
      </FormioV5FormRenderErrorBoundary>
    </>
  );
}
