import { sql } from 'drizzle-orm';
import { Pool, type PoolClient } from 'pg';
import { createDb, watchPoolErrors } from '../../../src/core/db/pool';
import { startFakePostgres } from './fakePostgres';

const MAX = 2;

// node-pg, pg-pool and drizzle are real; only the server they talk to is not Postgres.
describe('a database pool', () => {
  let postgres: Awaited<ReturnType<typeof startFakePostgres>>;
  let pool: Pool;
  let clients: PoolClient[];
  const log = { warn: jest.fn() };

  const open = (options: { query_timeout?: number } = {}) => {
    pool = new Pool({
      connectionString: postgres.connectionString,
      max: MAX,
      connectionTimeoutMillis: 1000,
      ...options,
    });
    clients = [];
    pool.on('connect', (client) => clients.push(client));
    watchPoolErrors(pool, log);
    return createDb(pool, {});
  };

  beforeEach(async () => {
    log.warn.mockReset();
    postgres = await startFakePostgres();
  });
  afterEach(async () => {
    await pool.end();
    await postgres.stop();
  });

  describe.each([
    [
      'terminated by the server',
      () => postgres.terminateAll(),
      { error: 'terminating connection due to administrator command', code: '57P01' },
    ],
    [
      'dropped without a message',
      () => postgres.dropAll(),
      { error: 'Connection terminated unexpectedly', code: undefined },
    ],
  ])('when a connection is %s', (_label, close, logged) => {
    const loseConnection = async () => {
      // Not `events.once`, which rejects on the `error` that comes first.
      const ended = new Promise<void>((resolve) => clients[0].once('end', () => resolve()));
      close();
      await ended;
    };
    const expectRecovery = async (db: ReturnType<typeof open>) => {
      await db.execute(sql`select 'after'`);
      expect(postgres.connections()).toBe(2);
      expect(log.warn.mock.calls).toEqual([[logged, 'Database connection lost']]);
    };

    it('logs one line and replaces it when it was idle', async () => {
      const db = open();
      await db.execute(sql`select 1`);
      await loseConnection();
      await expectRecovery(db);
    });

    it('fails the transaction that held it, logs one line and replaces it', async () => {
      const db = open();
      const transaction = db.transaction(async (tx) => {
        await loseConnection();
        await tx.execute(sql`select 1`);
      });
      await expect(transaction).rejects.toThrow();
      await expectRecovery(db);
    });
  });

  it.each(['drop', 'terminate'] as const)(
    'fails the query running on a lost connection, and logs one line (%s)',
    async (reply) => {
      const db = open();
      postgres.replyTo('select 1', reply);
      await expect(db.execute(sql`select 1`)).rejects.toThrow();
      await db.execute(sql`select 2`);
      expect(log.warn).toHaveBeenCalledTimes(1);
      expect(postgres.connections()).toBe(2);
    },
  );

  it('commits a transaction, returns its result and reuses the connection', async () => {
    const db = open();
    const run = () =>
      db.transaction(async (tx) => {
        await tx.execute(sql`select 1`);
        return 'done';
      });
    await expect(run()).resolves.toBe('done');
    await expect(run()).resolves.toBe('done');
    expect(postgres.statements).toEqual(Array(2).fill(['begin', 'select 1', 'commit']).flat());
    expect(postgres.connections()).toBe(1);
  });

  it('passes a transaction its options', async () => {
    await open().transaction(async () => undefined, {
      isolationLevel: 'repeatable read',
      accessMode: 'read only',
    });
    expect(postgres.statements[0]).toBe('begin isolation level repeatable read read only');
  });

  it('rolls a transaction back on an error, passes it on and reuses the connection', async () => {
    const db = open();
    const refused = new Error('refused');
    await expect(db.transaction(() => Promise.reject(refused))).rejects.toBe(refused);
    await db.execute(sql`select 1`);
    expect(postgres.statements).toEqual(['begin', 'rollback', 'select 1']);
    expect(postgres.connections()).toBe(1);
  });

  // A connection that is not given back holds its place in the pool for good.
  it.each([
    ['begin', 'drop', 'resolve'],
    ['begin', 'terminate', 'resolve'],
    ['begin', 'ignore', 'resolve'],
    ['commit', 'ignore', 'resolve'],
    ['rollback', 'ignore', 'reject'],
  ] as const)('closes the connection when %s fails (%s)', async (statement, reply, outcome) => {
    const db = open({ query_timeout: 50 });
    postgres.replyTo(statement, reply);
    const failures = MAX + 1;
    for (let i = 0; i < failures; i++) {
      const run = () => (outcome === 'reject' ? Promise.reject(new Error('refused')) : undefined);
      await expect(db.transaction(async () => run())).rejects.toThrow();
    }
    await db.execute(sql`select 1`);
    expect(postgres.connections()).toBe(failures + 1);
    // A statement that timed out is not a lost connection.
    expect(log.warn).toHaveBeenCalledTimes(reply === 'ignore' ? 0 : failures);
  });
});
