import type { DrizzleConfig } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { Pool, PoolClient } from 'pg';
import type { Logger } from 'pino';

type PgError = Error & { code?: string; severity?: string };

/**
 * Logs each connection the database side closes. Node exits on an `error` event nobody listens for,
 * and pg-pool listens only while a client is idle. node-pg has failed the client's queries by then,
 * and pg-pool replaces the client.
 */
export function watchPoolErrors(pool: Pool, log: Pick<Logger, 'warn'>): void {
  // One loss can arrive twice: as the server's message, then as the closed socket.
  const lost = new WeakSet<PoolClient>();
  const logLost = (client: PoolClient, err: PgError): void => {
    if (lost.has(client)) return;
    lost.add(client);
    log.warn({ error: err.message, code: err.code }, 'Database connection lost');
  };
  pool.on('connect', (client) => client.on('error', (err: PgError) => logLost(client, err)));
  // A query running when the server closes the connection gets the server's message in place of an
  // `error` event, and releases the client with it. A fatal error always closes the connection.
  pool.on('release', (err: PgError | undefined, client) => {
    if (err?.severity === 'FATAL') logLost(client, err);
  });
  // pg-pool emits an idle client's error here as well, once the listener above has logged it.
  pool.on('error', () => undefined);
}

/**
 * A drizzle database over `pool` whose transactions always give their connection back. drizzle's own
 * sends `begin` before the `try` that releases the connection, so a failed `begin` keeps it for good.
 */
export function createDb<TSchema extends Record<string, unknown>>(
  pool: Pool,
  config: DrizzleConfig<TSchema>,
) {
  const db = drizzle(pool, config);
  db.transaction = async (run, options) => {
    const client = await pool.connect();
    let runError: unknown;
    let failure: Error | true | undefined;
    try {
      return await drizzle(client, config).transaction(async (tx) => {
        try {
          return await run(tx);
        } catch (err) {
          runError = err;
          throw err;
        }
      }, options);
    } catch (err) {
      // drizzle rethrows the callback's error only after `rollback` succeeds. Any other error is from
      // `begin`, `commit` or `rollback`, and can leave a transaction open on the connection, so the
      // connection is closed. The driver's error goes with it, to say whether the connection was lost.
      if (err !== runError) {
        const cause = (err as { cause?: unknown } | undefined)?.cause;
        failure = cause instanceof Error ? cause : true;
      }
      throw err;
    } finally {
      client.release(failure);
    }
  };
  return db;
}
