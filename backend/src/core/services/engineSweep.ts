import type { Logger } from 'pino';
import { env, type FormEngineSweepSettings } from '../config/env';
import { db, type Tx } from '../db/client';
import { EngineWriteKind } from '../db/codes';
import {
  countDueEngineWriteIntentsOfOthers,
  deleteEngineWriteIntent,
  failEngineWriteIntent,
  findEngineWriteReferences,
  listDueEngineWriteIntents,
  lockDueEngineWriteIntent,
  type DueEngineWriteIntent,
  type EngineWriteIntent,
} from '../db/repos/engineWriteIntentRepo';
import { mapInOrder } from '../inOrder';
import type { FormEngineAdapter } from '../integrations/form-engine/FormEngineAdapter';
import {
  createFormEngineAdapter,
  getFormEnginePlugins,
} from '../integrations/form-engine/FormEngineRegistry';

const DEFAULT_ENGINE_BUDGET_MS = 5000;

/**
 * What the engine calls for one intent may take together. A write with the same id waits on the
 * intent's lock meanwhile, so it ends well before that wait times out. A lock timeout of 0 is none.
 */
const engineBudgetMs = (): number =>
  Math.ceil(env.getDbLockTimeoutMs() / 2) || DEFAULT_ENGINE_BUDGET_MS;

/** A sweep this module ends itself. Its message is stored and logged. */
class SweepError extends Error {}

/**
 * The type of a failure and its status or code. Never the message: an engine's can repeat the
 * answers it was sent.
 */
const describeFailure = (err: unknown): string => {
  if (err instanceof SweepError) return err.message;
  if (!(err instanceof Error)) return 'unknown error';
  const { status, code, cause } = err as Error & { status?: unknown; code?: unknown };
  const detail = status ?? code ?? (cause as { code?: unknown } | undefined)?.code;
  return [err.name, detail]
    .filter((part) => typeof part === 'string' || typeof part === 'number')
    .join(' ');
};

/** The engine documents of one write. */
interface WrittenDocuments {
  list: (signal: AbortSignal) => Promise<string[]>;
  remove: (engineRef: string, signal: AbortSignal) => Promise<void>;
}

const documentsOf = (
  intent: EngineWriteIntent,
  engine: FormEngineAdapter,
): WrittenDocuments | null => {
  const { kind, key, engineFormRef } = intent;
  if (kind === EngineWriteKind.schema) {
    if (!engine.listSchemaRefs || !engine.deleteSchema) return null;
    return {
      list: (signal) => engine.listSchemaRefs!(key, signal),
      remove: (engineRef, signal) => engine.deleteSchema!(engineRef, signal),
    };
  }
  if (!engine.listSubmissionRefs || !engine.deleteSubmission || !engineFormRef) return null;
  return {
    list: (signal) => engine.listSubmissionRefs!(engineFormRef, key, signal),
    remove: (engineRef, signal) => engine.deleteSubmission!(engineFormRef, engineRef, signal),
  };
};

/** Deletes the documents of a write that no row holds. */
const removeLeftovers = async (
  tx: Tx,
  intent: EngineWriteIntent,
  log: Logger,
  signal: AbortSignal,
): Promise<void> => {
  const documents = documentsOf(intent, createFormEngineAdapter(intent.engineCode));
  if (!documents) throw new SweepError('engine cannot list and delete documents');
  const { kind, key, workspaceId } = intent;
  const found = await documents.list(signal);
  const { written, referenced } = await findEngineWriteReferences(tx, intent, found);
  // The version's next save takes one of these by its name.
  if (kind === EngineWriteKind.schema && written === null) return;
  if (written && !found.includes(written)) {
    log.error(
      { kind, key, engineRef: written, workspaceId },
      'Form engine document of a committed write is missing',
    );
    // Any found is a copy of the one that is missing.
    if (found.length > 0) throw new SweepError('referenced document missing');
    return;
  }
  const leftovers = found.filter((ref) => !referenced.includes(ref));
  await mapInOrder(leftovers, async (engineRef) => {
    await documents.remove(engineRef, signal);
    log.info({ kind, key, engineRef, workspaceId }, 'Unused form engine document deleted');
  });
};

/**
 * Settles one intent under its lock. The only transaction that calls the engine: without the lock, a
 * retry could commit a document this is deleting. A delete that is cut off can still complete in the
 * engine after the lock is released.
 */
const settleIntent = (
  due: DueEngineWriteIntent,
  graceMs: number,
  log: Logger,
  stopping: AbortSignal,
): Promise<void> =>
  db.transaction(async (tx) => {
    const intent = await lockDueEngineWriteIntent(tx, due, graceMs);
    if (!intent) return;
    const budget = AbortSignal.timeout(engineBudgetMs());
    try {
      await removeLeftovers(tx, intent, log, AbortSignal.any([budget, stopping]));
    } catch (err) {
      throw budget.aborted ? new SweepError('engine timed out', { cause: err }) : err;
    }
    await deleteEngineWriteIntent(tx, intent.id);
  });

/**
 * One pass over the engine writes whose rows were not committed: deletes the documents they left and
 * then their intents. An intent that fails stays for a later pass, however often it has failed.
 * `stopping` ends the pass.
 */
export const sweepEngineWrites = async (
  settings: FormEngineSweepSettings,
  log: Logger,
  stopping: AbortSignal,
): Promise<void> => {
  const { graceMs } = settings;
  const installed = getFormEnginePlugins().map((plugin) => plugin.code);
  const others = await countDueEngineWriteIntentsOfOthers(installed, graceMs);
  others.forEach((other) => log.warn(other, 'Form engine is not installed; its writes stay'));

  const due = await listDueEngineWriteIntents(installed, settings);
  await mapInOrder(due, async (intent) => {
    if (stopping.aborted) return;
    try {
      await settleIntent(intent, graceMs, log, stopping);
    } catch (err) {
      if (stopping.aborted) return;
      const error = describeFailure(err);
      const failed = await failEngineWriteIntent(intent.id, error);
      if (failed) log.warn({ ...failed, error }, 'Form engine write not swept');
    }
  });
};
