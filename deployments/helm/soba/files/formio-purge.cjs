/**
 * Removes from MongoDB what Form.io only marks as deleted: the forms, submissions and actions whose
 * `deleted` time is more than FORMIO_PURGE_AFTER_DAYS ago. Runs in the Form.io image, in /app, so
 * that `mongodb` is the driver Form.io ships. Logs counts only.
 */
const { readFileSync } = require('node:fs');
const { MongoClient } = require('mongodb');

const COLLECTIONS = ['submissions', 'actions', 'forms'];
const PASSWORD_FILE = '/var/run/secrets/soba/mongodb/password';
const DAY_MS = 24 * 60 * 60 * 1000;

const log = (level, fields) =>
  console.log(JSON.stringify({ level, component: 'formio-purge', ...fields }));

const setting = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

/** Whole days, 1 or more: with 0, a record would go as soon as it is marked. */
const purgeAfterDays = () => {
  const value = setting('FORMIO_PURGE_AFTER_DAYS');
  if (!/^[1-9]\d{0,3}$/.test(value)) {
    throw new Error(
      `FORMIO_PURGE_AFTER_DAYS must be a whole number from 1 to 9999, got "${value}"`,
    );
  }
  return Number(value);
};

const purge = async () => {
  const days = purgeAfterDays();
  const client = new MongoClient(
    `mongodb://${setting('SOBA_MONGODB_HOST')}:${setting('SOBA_MONGODB_PORT')}`,
    {
      auth: {
        username: setting('SOBA_MONGODB_USERNAME'),
        password: readFileSync(PASSWORD_FILE, 'utf8'),
      },
      authSource: setting('SOBA_MONGODB_AUTH_SOURCE'),
      replicaSet: setting('SOBA_MONGODB_REPLICA_SET'),
    },
  );
  try {
    const db = client.db(setting('SOBA_MONGODB_DATABASE'));
    // Form.io stores the time as a number. $lt matches numbers only, so not a null or missing one.
    const marked = { deleted: { $lt: Date.now() - days * DAY_MS } };
    for (const collection of COLLECTIONS) {
      const { deletedCount } = await db.collection(collection).deleteMany(marked);
      log('info', { collection, removed: deletedCount, afterDays: days });
    }
  } finally {
    await client.close();
  }
};

purge().catch((err) => {
  log('error', { error: err.name, message: err.message });
  process.exitCode = 1;
});
