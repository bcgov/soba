// Runs the purge in the Form.io image the chart deploys, against a real MongoDB. Needs Docker.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const chart = fileURLToPath(new URL('..', import.meta.url));
const values = readFileSync(join(chart, 'values.yaml'), 'utf8');
const [, repository, tag] = values.match(/repository: (\S+\/formio)\n\s+tag: (\S+)/);
const FORMIO_IMAGE = `${repository}:${tag}`;
// The major version deployments/helm/action-mongodb runs.
const MONGO_IMAGE = 'mirror.gcr.io/library/mongo:8.2';

const name = `formio-purge-test-${randomBytes(4).toString('hex')}`;
const password = `p@ss/${randomBytes(12).toString('hex')}`;
const files = mkdtempSync(join(tmpdir(), 'formio-purge-'));
const SECRET = 'made-up answer';

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: 'pipe' });
const mongosh = (script) =>
  docker(
    ...['exec', name, 'mongosh', '--quiet', '--host', name, '-u', 'root', '-p', password],
    ...['--eval', `const formio = db.getSiblingDB('formio-ce'); ${script}`],
  );

/** One run as OpenShift makes it: an arbitrary user, a read-only file system and the memory limit. */
const purge = (env = {}, passwordFile = 'password') => {
  const settings = {
    SOBA_MONGODB_HOST: name,
    SOBA_MONGODB_PORT: '27017',
    SOBA_MONGODB_USERNAME: 'formio',
    SOBA_MONGODB_DATABASE: 'formio-ce',
    SOBA_MONGODB_AUTH_SOURCE: 'formio-ce',
    SOBA_MONGODB_REPLICA_SET: 'rs0',
    FORMIO_PURGE_AFTER_DAYS: '7',
    ...env,
  };
  const { status, stdout, stderr } = spawnSync(
    'docker',
    [
      ...['run', '--rm', '--platform', 'linux/amd64', '--network', name],
      ...['--user', '1005280000:0', '--read-only', '--cap-drop', 'ALL', '--memory', '256m'],
      ...['-v', `${join(chart, 'files/formio-purge.cjs')}:/app/formio-purge.cjs:ro`],
      ...['-v', `${join(files, passwordFile)}:/var/run/secrets/soba/mongodb/password:ro`],
      ...Object.entries(settings).flatMap(([key, value]) => ['-e', `${key}=${value}`]),
      ...['--entrypoint', 'node', FORMIO_IMAGE, 'formio-purge.cjs'],
    ],
    { encoding: 'utf8' },
  );
  const lines = stdout.split('\n').filter((line) => line.startsWith('{'));
  return { status, output: stdout + stderr, log: lines.map((line) => JSON.parse(line)) };
};

const COLLECTIONS = ['submissions', 'actions', 'forms'];
const ALL = ['marked 8 days ago', 'marked 6 days ago', 'marked as null', 'not marked'];
/** The ids left in each collection. */
const left = () =>
  JSON.parse(
    mongosh(
      `print(JSON.stringify(Object.fromEntries([...${JSON.stringify(COLLECTIONS)}, 'roles'].map((c) =>
        [c, formio[c].find().sort({ order: 1 }).toArray().map((d) => d._id)]))))`,
    ),
  );
const everywhere = (ids) => Object.fromEntries(COLLECTIONS.map((collection) => [collection, ids]));

before(() => {
  writeFileSync(join(files, 'password'), password, { mode: 0o644 });
  writeFileSync(join(files, 'wrong'), 'wrong', { mode: 0o644 });
  docker('network', 'create', name);
  docker(
    ...['run', '-d', '--name', name, '--hostname', name, '--network', name],
    ...['-e', 'MONGO_INITDB_ROOT_USERNAME=root', '-e', `MONGO_INITDB_ROOT_PASSWORD=${password}`],
    ...['--entrypoint', 'bash', MONGO_IMAGE, '-c'],
    `head -c 96 /dev/urandom | base64 > /tmp/key && chmod 400 /tmp/key && chown mongodb /tmp/key &&
      exec docker-entrypoint.sh mongod --bind_ip_all --replSet rs0 --keyFile /tmp/key`,
  );
  // Answers on its host name only once the image's own set-up is done.
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      mongosh(`try { rs.status() } catch { rs.initiate({ _id: 'rs0', members: [{ _id: 0, host: '${name}:27017' }] }) }
        if (!db.hello().isWritablePrimary) throw new Error('no primary yet');`);
      break;
    } catch (err) {
      if (Date.now() > deadline) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
    }
  }
  mongosh(`formio.createUser({ user: 'formio', pwd: '${password}',
    roles: [{ role: 'readWrite', db: 'formio-ce' }] })`);
});

after(() => {
  spawnSync('docker', ['rm', '-f', '-v', name]);
  spawnSync('docker', ['network', 'rm', name]);
  rmSync(files, { recursive: true, force: true });
});

beforeEach(() => {
  mongosh(`const day = 24 * 60 * 60 * 1000, [old, recent, empty, live] = ${JSON.stringify(ALL)};
    [...${JSON.stringify(COLLECTIONS)}, 'roles'].forEach((c) => {
      formio[c].deleteMany({});
      formio[c].insertMany([
        { _id: old, order: 1, deleted: Date.now() - 8 * day, data: '${SECRET}' },
        { _id: recent, order: 2, deleted: Date.now() - 6 * day, data: '${SECRET}' },
        { _id: empty, order: 3, deleted: null, data: '${SECRET}' },
        { _id: live, order: 4, data: '${SECRET}' },
      ]);
    });`);
});

test('removes what was marked longer ago than the window, and nothing else', () => {
  const run = purge();

  assert.equal(run.status, 0, run.output);
  assert.deepEqual(left(), { ...everywhere(ALL.slice(1)), roles: ALL });
  assert.deepEqual(
    run.log.map(({ collection, removed }) => [collection, removed]),
    COLLECTIONS.map((collection) => [collection, 1]),
  );
  assert.ok(!run.output.includes(SECRET));
});

test('takes the window from its setting', () => {
  assert.equal(purge({ FORMIO_PURGE_AFTER_DAYS: '5' }).status, 0);

  assert.deepEqual(left(), { ...everywhere(ALL.slice(2)), roles: ALL });
});

for (const days of ['', '0', '-1', '1.5', 'x']) {
  test(`fails and removes nothing when the window is "${days}"`, () => {
    const run = purge({ FORMIO_PURGE_AFTER_DAYS: days });

    assert.equal(run.status, 1, run.output);
    assert.match(run.log[0].message, /^FORMIO_PURGE_AFTER_DAYS /);
    assert.deepEqual(left(), { ...everywhere(ALL), roles: ALL });
  });
}

test('fails when MongoDB refuses it', () => {
  const run = purge({}, 'wrong');

  assert.equal(run.status, 1, run.output);
  assert.equal(run.log[0].level, 'error');
  assert.match(run.log[0].message, /Authentication failed/);
});
