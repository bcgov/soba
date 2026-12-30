import { index, timestamp, varchar } from 'drizzle-orm/pg-core';
import { sobaSchema } from './core';
/** Turnstile tokens already accepted, so each opens one submission. Rows outlive the token briefly. */
export const turnstileSpentTokens = sobaSchema.table(
  'turnstile_spent_token',
  {
    id: varchar('id', { length: 64 }).primaryKey(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('turnstile_spent_token_expires_at_idx').on(t.expiresAt)],
);
