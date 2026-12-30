import { sql } from 'drizzle-orm';
import { db } from '../../core/db/client';
import { log } from '../../core/logging';

const SWEEP_INTERVAL_MS = 10 * 60 * 1000;
const SWEEP_LOCK_KEY = 0x54_53_4f_42;
let timer: NodeJS.Timeout | undefined;

export const sweepSpentTurnstileTokens = () =>
  db.execute(sql`
    WITH sweep_lock AS MATERIALIZED (SELECT pg_try_advisory_xact_lock(${SWEEP_LOCK_KEY}) AS acquired),
    expired AS (
      SELECT t.id FROM soba.turnstile_spent_token t, sweep_lock
      WHERE sweep_lock.acquired AND t.expires_at <= now() - interval '5 minutes'
      ORDER BY t.expires_at
      LIMIT 10000
      FOR UPDATE OF t SKIP LOCKED
    )
    DELETE FROM soba.turnstile_spent_token USING expired
    WHERE soba.turnstile_spent_token.id = expired.id`);
export const startTurnstileCleanup = (): void => {
  if (timer) return;
  timer = setInterval(() => {
    sweepSpentTurnstileTokens().catch((err: unknown) =>
      log.warn({ err }, 'Turnstile spent-token cleanup failed'),
    );
  }, SWEEP_INTERVAL_MS);
  timer.unref();
};
export const stopTurnstileCleanup = (): void => {
  clearInterval(timer);
  timer = undefined;
};
