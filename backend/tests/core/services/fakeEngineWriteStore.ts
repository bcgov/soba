import type { EngineWrite } from '../../../src/core/db/repos/engineWriteIntentRepo';
import type { SaveSubmissionInput } from '../../../src/core/db/repos/submissionRepo';
import {
  FORM_PKEY,
  FORM_VERSION_PKEY,
  FORM_WORKSPACE_NAME_UNIQUE,
  SUBMISSION_REVISION_PKEY,
} from '../../../src/core/db/schema';

type Row = Record<string, unknown> & { id: string };
type Tx = { undo: Array<() => void> };

interface Intent {
  kind: string;
  key: string;
  engineCode: string;
  engineFormRef?: string;
  submissionId?: string;
  writeCount: number;
}

const uniqueViolationOn = (constraint: string) =>
  Object.assign(new Error('Failed query'), {
    cause: { code: '23505', severity: 'ERROR', constraint },
  });

/** `fn` as an async function: its result, or what it throws, arrives as a promise. */
const answers =
  <A extends unknown[], R>(fn: (...args: A) => R) =>
  (...args: A): Promise<R> =>
    Promise.resolve().then(() => fn(...args));

const intentId = (kind: string, key: string) => `${kind}:${key}`;

/**
 * The rows the engine write paths touch, in memory, behind fakes of the repos they call. A
 * transaction that throws undoes its own writes. Transactions that overlap see each other's writes and
 * do not wait, unlike in Postgres.
 */
export class FakeEngineWriteStore {
  readonly forms = new Map<string, Row>();
  readonly versions = new Map<string, Row>();
  readonly submissions = new Map<string, Row>();
  readonly revisions = new Map<string, Row>();
  readonly intents = new Map<string, Intent>();
  /** Thrown by the next transaction in place of its commit. */
  failNextCommit: Error | null = null;
  /** Thrown instead of recording an intent. */
  failIntents: Error | null = null;

  reset(): void {
    [this.forms, this.versions, this.submissions, this.revisions, this.intents].forEach((rows) =>
      rows.clear(),
    );
    this.failNextCommit = null;
    this.failIntents = null;
  }

  readonly transaction = async <T>(run: (tx: Tx) => Promise<T>): Promise<T> => {
    const tx: Tx = { undo: [] };
    try {
      const result = await run(tx);
      const failure = this.failNextCommit;
      this.failNextCommit = null;
      if (failure) throw failure;
      return result;
    } catch (err) {
      while (tx.undo.length > 0) tx.undo.pop()!();
      throw err;
    }
  };

  private put<R>(rows: Map<string, R>, id: string, row: R | undefined, tx?: Tx): void {
    const before = rows.get(id);
    if (row === undefined) rows.delete(id);
    else rows.set(id, row);
    tx?.undo.push(() => (before === undefined ? rows.delete(id) : rows.set(id, before)));
  }

  private patch(rows: Map<string, Row>, id: string, patch: object, tx?: Tx): Row | null {
    const row = rows.get(id);
    if (!row) return null;
    const patched = { ...row, ...patch };
    this.put(rows, id, patched, tx);
    return patched;
  }

  readonly intentRepo = {
    recordEngineWriteIntent: answers((write: EngineWrite) => {
      if (this.failIntents) throw this.failIntents;
      const key = write.kind === 'schema' ? write.formVersionId : write.revisionId;
      const id = intentId(write.kind, key);
      this.intents.set(id, {
        kind: write.kind,
        key,
        engineCode: write.engineCode,
        ...(write.kind === 'submission' && {
          engineFormRef: write.engineFormRef,
          submissionId: write.submissionId,
        }),
        writeCount: (this.intents.get(id)?.writeCount ?? 0) + 1,
      });
    }),
    settleEngineWriteIntent: answers((tx: Tx, kind: string, key: string) => {
      const id = intentId(kind, key);
      if (this.intents.get(id)?.writeCount === 1) this.put(this.intents, id, undefined, tx);
    }),
  };

  readonly formRepo = {
    findFormAnywhere: answers((id: string) => this.forms.get(id) ?? null),
    getFormById: answers((_workspaceId: string, id: string) => this.forms.get(id) ?? null),
    getFormEngineCodeForForm: answers(
      (_workspaceId: string, id: string) => this.forms.get(id)?.formEngineCode ?? null,
    ),
    formNameExistsInWorkspace: answers((_workspaceId: string, name: string) =>
      [...this.forms.values()].some((form) => form.name === name),
    ),
    createForm: async (input: Row, tx: Tx) => {
      if (this.forms.has(input.id)) throw uniqueViolationOn(FORM_PKEY);
      if (await this.formRepo.formNameExistsInWorkspace('', input.name as string)) {
        throw uniqueViolationOn(FORM_WORKSPACE_NAME_UNIQUE);
      }
      this.put(this.forms, input.id, { ...input, deletedAt: null }, tx);
      return this.forms.get(input.id);
    },
  };

  readonly versionRepo = {
    findFormVersionAnywhere: answers((id: string) => this.versions.get(id) ?? null),
    getFormVersionById: answers(
      (_workspaceId: string, id: string) => this.versions.get(id) ?? null,
    ),
    lockFormVersion: answers((_workspaceId: string, id: string) => this.versions.get(id) ?? null),
    getCurrentFormVersion: answers(
      (_workspaceId: string, formId: string) =>
        [...this.versions.values()].find((version) => version.formId === formId) ?? null,
    ),
    createFormVersionDraft: answers((input: Row, tx: Tx) => {
      if (this.versions.has(input.id)) throw uniqueViolationOn(FORM_VERSION_PKEY);
      const row = { state: 'opened', currentRevisionNo: 0, deletedAt: null, ...input };
      this.put(this.versions, input.id, row, tx);
      return row;
    }),
    updateFormVersionDraft: answers(
      (_workspaceId: string, id: string, _by: string | null, patch: object, tx?: Tx) =>
        this.patch(this.versions, id, patch, tx),
    ),
    finishFormVersionProvisioning: answers(
      (
        _workspaceId: string,
        id: string,
        _by: string | null,
        _claimedAt: Date,
        patch: object,
        tx?: Tx,
      ) => this.patch(this.versions, id, patch, tx),
    ),
    appendFormVersionRevision: answers((input: { formVersionId: string }) =>
      this.versions.get(input.formVersionId),
    ),
  };

  readonly submissionRepo = {
    getSubmissionRecordById: answers(
      (_workspaceId: string, id: string) => this.submissions.get(id) ?? null,
    ),
    getSubmissionRevisionById: answers((id: string) => this.revisions.get(id) ?? null),
    getFormVersionLabels: answers(() => ({
      form: { name: 'Form' },
      formVersion: { versionNo: 1 },
    })),
    updateSubmissionDraft: answers(
      (_workspaceId: string, id: string, _by: unknown, patch: object) =>
        this.patch(this.submissions, id, patch),
    ),
    clearSubmissionProvisioning: answers((_workspaceId: string, id: string) =>
      this.patch(this.submissions, id, { engineSyncStatus: 'ready' }),
    ),
    failSubmissionProvisioning: answers((_workspaceId: string, id: string) =>
      this.patch(this.submissions, id, { engineSyncStatus: 'error' }),
    ),
    appendSubmissionRevision: (input: SaveSubmissionInput) =>
      this.transaction(async (tx) => {
        const submission = this.submissions.get(input.submissionId)!;
        const recorded = this.revisions.get(input.revisionId);
        if (recorded) {
          if (recorded.submissionId !== input.submissionId) {
            throw uniqueViolationOn(SUBMISSION_REVISION_PKEY);
          }
          return { ...recorded, outcome: 'replayed', record: submission, revisionId: recorded.id };
        }
        const isCurrent =
          input.status === 'current' && submission.headRevisionId === input.parentRevisionId;
        await this.addRevision(input, isCurrent, tx);
        return {
          outcome: isCurrent ? 'appended' : 'pending',
          record: this.submissions.get(input.submissionId),
          revisionId: input.revisionId,
          revisionNo: this.revisions.size,
          status: isCurrent ? 'current' : 'pending',
          reason: isCurrent ? 'accepted' : 'conflict',
        };
      }),
    appendStaffEdit: (input: {
      submissionId: string;
      revisionId: string;
      baseRevisionId: string;
      actorId: string;
      afterEngineSubmissionRef: string;
    }) =>
      this.transaction(async (tx) => {
        const submission = this.submissions.get(input.submissionId)!;
        if (submission.headRevisionId !== input.baseRevisionId) return { outcome: 'stale' };
        await this.addRevision({ ...input, eventType: 'edited' }, true, tx);
        return { outcome: 'edited', record: this.submissions.get(input.submissionId) };
      }),
  };

  private async addRevision(
    input: {
      submissionId: string;
      revisionId: string;
      actorId: string;
      eventType: string;
      afterEngineSubmissionRef: string;
    },
    isCurrent: boolean,
    tx: Tx,
  ): Promise<void> {
    const { submissionId, revisionId, afterEngineSubmissionRef } = input;
    const revision = {
      id: revisionId,
      submissionId,
      eventType: input.eventType,
      changedBy: input.actorId,
      afterEngineSubmissionRef,
      status: isCurrent ? 'current' : 'pending',
    };
    this.put(this.revisions, revisionId, revision, tx);
    if (isCurrent) {
      const head = {
        headRevisionId: revisionId,
        engineSubmissionRef: afterEngineSubmissionRef,
        engineSyncStatus: 'ready',
      };
      this.patch(this.submissions, submissionId, head, tx);
    }
    await this.intentRepo.settleEngineWriteIntent(tx, 'submission', revisionId);
  }
}

export const store = new FakeEngineWriteStore();
