import { sql } from 'drizzle-orm';
import { check, integer, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { idColumn } from './audit';
import { sobaSchema, workspaces } from './core';

/**
 * Form engine writes not yet known to be referenced by a row. An intent is committed before the
 * engine call and removed with the rows that reference the document, so one that remains marks a
 * write that may have left a document with no owner. Never holds answers or schema content.
 */
export const engineWriteIntents = sobaSchema.table(
  'engine_write_intent',
  {
    id: idColumn(),
    kind: text('kind').notNull(),
    /** The form version id of a schema, the revision id of a submission. */
    key: uuid('key').notNull(),
    engineCode: text('engine_code').notNull(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    /** Submissions only: the engine form the document is written under. */
    engineFormRef: text('engine_form_ref'),
    /** Submissions only. No foreign key: an intent does not keep its submission from being deleted. */
    submissionId: uuid('submission_id'),
    /** Writes that used the key; more than one can leave more than one document. */
    writeCount: integer('write_count').notNull().default(1),
    /** The latest write's start. */
    writtenAt: timestamp('written_at', { withTimezone: true }).notNull().defaultNow(),
    sweepAttempts: integer('sweep_attempts').notNull().default(0),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    kindKeyUnique: uniqueIndex('engine_write_intent_kind_key_uq').on(table.kind, table.key),
    kindCheck: check(
      'engine_write_intent_kind_check',
      sql`${table.kind} in ('schema', 'submission')`,
    ),
  }),
);
