import { and, asc, count, eq, inArray, lt, notInArray, or, sql } from 'drizzle-orm';
import { db, type Tx } from '../client';
import { EngineWriteKind, type EngineWriteKindCode } from '../codes';
import {
  engineWriteIntents as intents,
  formVersionRevisions,
  formVersions,
  submissionRevisions,
  submissions,
} from '../schema';

/** A document about to be written to a form engine, by the id it is written for. */
export type EngineWrite = { engineCode: string; workspaceId: string } & (
  | { kind: typeof EngineWriteKind.schema; formVersionId: string }
  | {
      kind: typeof EngineWriteKind.submission;
      revisionId: string;
      submissionId: string;
      engineFormRef: string;
    }
);

const targetOf = (write: EngineWrite) =>
  write.kind === EngineWriteKind.schema
    ? { key: write.formVersionId, engineFormRef: null, submissionId: null }
    : {
        key: write.revisionId,
        engineFormRef: write.engineFormRef,
        submissionId: write.submissionId,
      };

/**
 * Records an engine write that is about to start; another write with the same id is counted on the
 * same intent. False when the intent is another submission's: it names one engine form, so it cannot
 * stand for both writes. Takes no transaction: the intent must be committed before the engine is
 * called.
 */
export const recordEngineWriteIntent = async (write: EngineWrite): Promise<boolean> => {
  const { kind, engineCode, workspaceId } = write;
  const { key, ...target } = targetOf(write);
  const recorded = await db
    .insert(intents)
    .values({ kind, key, engineCode, workspaceId, ...target })
    .onConflictDoUpdate({
      target: [intents.kind, intents.key],
      set: {
        engineCode,
        workspaceId,
        ...target,
        writeCount: sql`${intents.writeCount} + 1`,
        writtenAt: sql`now()`,
      },
      setWhere: sql`${intents.submissionId} is not distinct from excluded.submission_id`,
    })
    .returning({ id: intents.id });
  return recorded.length > 0;
};

/**
 * Removes a write's intent in the transaction that inserts the row referencing its document. The
 * intent stays when another write used the id, since that one may have left a document too.
 */
export const settleEngineWriteIntent = async (
  tx: Tx,
  kind: EngineWriteKindCode,
  key: string,
): Promise<void> => {
  await tx
    .delete(intents)
    .where(and(eq(intents.kind, kind), eq(intents.key, key), eq(intents.writeCount, 1)));
};

export type EngineWriteIntent = typeof intents.$inferSelect;
/** An intent as a sweep pass listed it. */
export type DueEngineWriteIntent = Pick<EngineWriteIntent, 'id' | 'sweepAttempts'>;

const isDue = (graceMs: number) =>
  lt(intents.writtenAt, sql`now() - ${graceMs} * interval '1 millisecond'`);

/**
 * The intents whose latest write started more than `graceMs` ago, for the engines given. Fewest
 * attempts first, so intents that keep failing do not hold back the rest.
 */
export const listDueEngineWriteIntents = (
  engineCodes: string[],
  { graceMs, batch }: { graceMs: number; batch: number },
): Promise<DueEngineWriteIntent[]> =>
  db
    .select({ id: intents.id, sweepAttempts: intents.sweepAttempts })
    .from(intents)
    .where(and(inArray(intents.engineCode, engineCodes), isDue(graceMs)))
    .orderBy(asc(intents.sweepAttempts), asc(intents.writtenAt))
    .limit(batch);

/** How many due intents each engine other than the ones given has. */
export const countDueEngineWriteIntentsOfOthers = (
  engineCodes: string[],
  graceMs: number,
): Promise<{ engineCode: string; intents: number }[]> =>
  db
    .select({ engineCode: intents.engineCode, intents: count() })
    .from(intents)
    .where(and(notInArray(intents.engineCode, engineCodes), isDue(graceMs)))
    .groupBy(intents.engineCode);

/**
 * Locks a listed intent until `tx` ends; a write with the same id waits for that before it calls the
 * engine. Undefined when another pod holds the intent or has tried it since, or when it was settled
 * or written again.
 */
export const lockDueEngineWriteIntent = async (
  tx: Tx,
  { id, sweepAttempts }: DueEngineWriteIntent,
  graceMs: number,
): Promise<EngineWriteIntent | undefined> => {
  const [intent] = await tx
    .select()
    .from(intents)
    .where(and(eq(intents.id, id), eq(intents.sweepAttempts, sweepAttempts), isDue(graceMs)))
    .for('update', { skipLocked: true });
  return intent;
};

export const deleteEngineWriteIntent = async (tx: Tx, id: string): Promise<void> => {
  await tx.delete(intents).where(eq(intents.id, id));
};

/** Counts a failed sweep of an intent. Undefined when the intent is gone. */
export const failEngineWriteIntent = async (
  id: string,
  lastError: string,
): Promise<
  Pick<EngineWriteIntent, 'kind' | 'key' | 'workspaceId' | 'sweepAttempts'> | undefined
> => {
  const [failed] = await db
    .update(intents)
    .set({ sweepAttempts: sql`${intents.sweepAttempts} + 1`, lastError })
    .where(eq(intents.id, id))
    .returning({
      kind: intents.kind,
      key: intents.key,
      workspaceId: intents.workspaceId,
      sweepAttempts: intents.sweepAttempts,
    });
  return failed;
};

export interface EngineWriteReferences {
  /** The document of the row the write was for: null when it has none, undefined with no row. */
  written: string | null | undefined;
  /** Those of the refs given that a row holds. */
  referenced: string[];
}

const schemaReferences = async (
  tx: Tx,
  formVersionId: string,
  refs: string[],
): Promise<EngineWriteReferences> => {
  const { beforeEngineSchemaRef: before, afterEngineSchemaRef: after } = formVersionRevisions;
  const rows = await tx
    .select({ written: formVersions.engineSchemaRef, before, after })
    .from(formVersions)
    .leftJoin(
      formVersionRevisions,
      and(
        eq(formVersionRevisions.workspaceId, formVersions.workspaceId),
        eq(formVersionRevisions.formVersionId, formVersions.id),
        or(inArray(before, refs), inArray(after, refs)),
      ),
    )
    .where(eq(formVersions.id, formVersionId));
  const held = new Set(rows.flatMap((row) => [row.written, row.before, row.after]));
  return { written: rows[0]?.written, referenced: refs.filter((ref) => held.has(ref)) };
};

const submissionReferences = async (
  tx: Tx,
  revisionId: string,
  submissionId: string | null,
  refs: string[],
): Promise<EngineWriteReferences> => {
  const { beforeEngineSubmissionRef: before, afterEngineSubmissionRef: after } =
    submissionRevisions;
  const [revision] = await tx
    .select({ submissionId: submissionRevisions.submissionId, written: after })
    .from(submissionRevisions)
    .where(eq(submissionRevisions.id, revisionId));
  const owners = [revision?.submissionId, submissionId].filter((id) => typeof id === 'string');
  const rows = await tx
    .select({ current: submissions.engineSubmissionRef, before, after })
    .from(submissions)
    .leftJoin(
      submissionRevisions,
      and(
        eq(submissionRevisions.workspaceId, submissions.workspaceId),
        eq(submissionRevisions.submissionId, submissions.id),
        or(inArray(before, refs), inArray(after, refs)),
      ),
    )
    .where(inArray(submissions.id, owners));
  const held = new Set(rows.flatMap((row) => [row.current, row.before, row.after]));
  // Another submission can have committed the id; its document is not this write's.
  const written = revision?.submissionId === submissionId ? revision?.written : undefined;
  return { written, referenced: refs.filter((ref) => held.has(ref)) };
};

/**
 * The rows that hold the documents of a write, soft-deleted ones included. Reached by the ids the
 * write was for, which are the only rows that can hold them: the ref columns have no index.
 */
export const findEngineWriteReferences = (
  tx: Tx,
  { kind, key, submissionId }: Pick<EngineWriteIntent, 'kind' | 'key' | 'submissionId'>,
  refs: string[],
): Promise<EngineWriteReferences> =>
  kind === EngineWriteKind.schema
    ? schemaReferences(tx, key, refs)
    : submissionReferences(tx, key, submissionId, refs);
