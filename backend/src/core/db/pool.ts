import type { DrizzleConfig } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { Pool, PoolClient } from 'pg';
import type { Logger } from 'pino';

type PgError = Error & { code?: string; severity?: string };

/** How each watched pool logs a lost connection, once. */
const logLostOn = new WeakMap<Pool, (client: PoolClient, err: PgError) => void>();

/** The fatal database error in `err` or its causes. A fatal error always closes the connection. */
function fatalIn(err: unknown): PgError | undefined {
  const seen = new Set<unknown>();
  for (let e: unknown = err; e instanceof Error && !seen.has(e); e = e.cause) {
    seen.add(e);
    if ((e as PgError).severity === 'FATAL') return e;
  }
  return undefined;
}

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
  logLostOn.set(pool, logLost);
  pool.on('connect', (client) => client.on('error', (err: PgError) => logLost(client, err)));
  // A query running when the server closes the connection gets the server's message in place of an
  // `error` event, and releases the client with it.
  pool.on('release', (err: unknown, client) => {
    const fatal = fatalIn(err);
    if (fatal) logLost(client, fatal);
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
    // Log a lost connection with the database's message as soon as it arrives. The closed socket
    // follows, and the `rollback` drizzle sends fails with that.
    const noteLost = (err: unknown) => {
      const fatal = fatalIn(err);
      if (fatal) logLostOn.get(pool)?.(client, fatal);
    };
    let runError: unknown;
    let reusable = false;
    try {
      const result = await drizzle(client, config).transaction(async (tx) => {
        try {
          return await run(tx);
        } catch (err) {
          runError = err;
          noteLost(err);
          throw err;
        }
      }, options);
      reusable = true;
      return result;
    } catch (err) {
      // drizzle rethrows the callback's error only after `rollback` succeeds. Any other error is from
      // `begin`, `commit` or `rollback`, and can leave a transaction open on the connection.
      reusable = err === runError;
      noteLost(err);
      throw err;
    } finally {
      client.release(!reusable);
    }
  };
  return db;
}
