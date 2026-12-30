import type {
  CreateSubmissionInput,
  FormEngineAdapter,
  UpsertSchemaInput,
} from '../../../../src/core/integrations/form-engine/FormEngineAdapter';
import { InternalError } from '../../../../src/core/errors';
import { ApiErrorCodes } from '@soba/lib';

const documentMissing = () =>
  new InternalError('Form engine document is missing', ApiErrorCodes.engine_document_missing);

/**
 * A form engine that keeps its documents in memory, with the identity rules of the adapter
 * contract: a schema is found by form version id and a submission by revision id before one is
 * added, so writes that overlap can each add a document. As in the Form.io adapter, a document that
 * is gone fails the read or write that needs it, and counts as deleted for a delete.
 * A call whose signal has fired does nothing.
 */
export class FakeFormEngine implements FormEngineAdapter {
  readonly schemas = new Map<
    string,
    { formVersionId: string; schema: Record<string, unknown>; title?: string }
  >();
  readonly submissions = new Map<
    string,
    { engineFormRef: string; revisionId: string; data: Record<string, unknown> }
  >();
  /** Awaited after the lookup and before the document is stored; a throw stores nothing. */
  beforeStore: () => void | Promise<void> = () => undefined;
  /** Awaited once the document is stored; a throw loses the answer to a write that landed. */
  afterStore: () => void | Promise<void> = () => undefined;

  private issued = 0;

  async upsertSchema(input: UpsertSchemaInput): Promise<{ engineRef: string }> {
    const found = await this.listSchemaRefs(input.formVersionId);
    const known = input.engineRef && found.includes(input.engineRef) ? input.engineRef : found[0];
    await this.beforeStore();
    if (known && !this.schemas.has(known)) throw documentMissing();
    const engineRef = known ?? this.nextRef('schema');
    if (input.engineRef) {
      found.filter((ref) => ref !== engineRef).forEach((ref) => this.schemas.delete(ref));
    }
    const { formVersionId, schema, title } = input;
    this.schemas.set(engineRef, { formVersionId, schema, title });
    await this.afterStore();
    return { engineRef };
  }

  readSchema(engineRef: string): Promise<Record<string, unknown> | null> {
    const document = this.schemas.get(engineRef);
    return document ? Promise.resolve(document.schema) : Promise.reject(documentMissing());
  }

  /** The form's submissions go with it. */
  deleteSchema(engineRef: string, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.reject(signal.reason);
    this.schemas.delete(engineRef);
    for (const [ref, { engineFormRef }] of this.submissions) {
      if (engineFormRef === engineRef) this.submissions.delete(ref);
    }
    return Promise.resolve();
  }

  listSchemaRefs(formVersionId: string, signal?: AbortSignal): Promise<string[]> {
    if (signal?.aborted) return Promise.reject(signal.reason);
    const refs = [...this.schemas]
      .filter(([, document]) => document.formVersionId === formVersionId)
      .map(([ref]) => ref);
    return Promise.resolve(refs);
  }

  async createSubmission(input: CreateSubmissionInput): Promise<{ engineRef: string }> {
    const { engineFormRef, revisionId, data } = input;
    if (!this.schemas.has(engineFormRef)) throw documentMissing();
    const [known] = await this.listSubmissionRefs(engineFormRef, revisionId);
    if (known) return { engineRef: known };
    await this.beforeStore();
    if (!this.schemas.has(engineFormRef)) throw documentMissing();
    const engineRef = this.nextRef('submission');
    this.submissions.set(engineRef, { engineFormRef, revisionId, data });
    await this.afterStore();
    return { engineRef };
  }

  readSubmission(
    engineFormRef: string,
    engineRef: string,
  ): Promise<Record<string, unknown> | null> {
    const document = this.submissions.get(engineRef);
    return document?.engineFormRef === engineFormRef
      ? Promise.resolve({ data: document.data })
      : Promise.reject(documentMissing());
  }

  deleteSubmission(engineFormRef: string, engineRef: string, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.reject(signal.reason);
    if (this.submissions.get(engineRef)?.engineFormRef === engineFormRef) {
      this.submissions.delete(engineRef);
    }
    return Promise.resolve();
  }

  listSubmissionRefs(
    engineFormRef: string,
    revisionId: string,
    signal?: AbortSignal,
  ): Promise<string[]> {
    if (signal?.aborted) return Promise.reject(signal.reason);
    const refs = [...this.submissions]
      .filter(
        ([, document]) =>
          document.engineFormRef === engineFormRef && document.revisionId === revisionId,
      )
      .map(([ref]) => ref);
    return Promise.resolve(refs);
  }

  private nextRef(kind: string): string {
    this.issued += 1;
    return `${kind}-${this.issued}`;
  }
}
