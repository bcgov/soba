import { and, eq, sql } from 'drizzle-orm';
import { db, type Tx } from '../client';
import { EngineWriteKind, type EngineWriteKindCode } from '../codes';
import { engineWriteIntents as intents } from '../schema';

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
 * same intent. Takes no transaction: the intent must be committed before the engine is called.
 */
export const recordEngineWriteIntent = async (write: EngineWrite): Promise<void> => {
  const { kind, engineCode, workspaceId } = write;
  const { key, ...target } = targetOf(write);
  await db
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
    });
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
