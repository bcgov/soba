// Runs the purge job as the chart renders it, against a real MongoDB. Needs Docker and Helm.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const chart = fileURLToPath(new URL('..', import.meta.url));
// The major version deployments/helm/action-mongodb runs.
const MONGO_IMAGE = 'mirror.gcr.io/library/mongo:8.2';

const name = `formio-purge-test-${randomBytes(4).toString('hex')}`;
const password = `p@ss/${randomBytes(12).toString('hex')}`;
const files = mkdtempSync(join(tmpdir(), 'formio-purge-'));
const SECRET = 'made-up answer';
const RELEASE = 'soba-prod';

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: 'pipe' });
const mongosh = (script) =>
  docker(
    ...['exec', name, 'mongosh', '--quiet', '--host', name, '-u', 'root', '-p', password],
    ...['--eval', `const formio = db.getSiblingDB('formio-ce'); ${script}`],
  );

const helm = (...args) => execFileSync('helm', args, { encoding: 'utf8', stdio: 'pipe' });
/** What the chart renders for an environment. Helm also turns its YAML into JSON. */
const render = (release, environment) => {
  const rendered = helm(
    ...['template', release, chart, '-f', join(chart, `values-${environment}.yaml`)],
    ...[
      '--set-string',
      `mongodb.external.host=${name},mongodb.external.authSecretName=mongodb-auth`,
    ],
    ...['--set-string', 'vault.role=x,vault.secretPath=x,vault.serviceAccountName=x'],
    ...['--set-string', 'database.existingSecretName=x,global.prNumber=1'],
  );
  const converter = join(files, 'converter');
  mkdirSync(join(converter, 'templates'), { recursive: true });
  writeFileSync(join(converter, 'Chart.yaml'), 'apiVersion: v2\nname: converter\nversion: 0.0.1\n');
  writeFileSync(join(converter, 'rendered.yaml'), rendered);
  writeFileSync(
    join(converter, 'templates/json.yaml'),
    '{{ range splitList "\\n---\\n" (.Files.Get "rendered.yaml") }}\n#json {{ fromYaml . | toJson }}\n{{ end }}',
  );
  return helm('template', converter)
    .split('\n')
    .filter((line) => line.startsWith('#json '))
    .map((line) => JSON.parse(line.slice('#json '.length)))
    .filter((object) => object.kind);
};
const chartObjects = render(RELEASE, 'prod');
const find = (kind, objectName) =>
  chartObjects.find((object) => object.kind === kind && object.metadata.name === objectName);
const cronJob = find('CronJob', `${RELEASE}-formio-purge`);
const { metadata: podMetadata, spec: pod } = cronJob.spec.jobTemplate.spec.template;
const [container] = pod.containers;

/** Writes the pod's volumes to disk, as Kubernetes would, and returns their folders by name. */
const writeVolumes = (mongoPassword) =>
  Object.fromEntries(
    pod.volumes.map(({ name: volume, configMap, secret }) => {
      const folder = join(files, volume);
      mkdirSync(folder, { recursive: true });
      const contents = configMap
        ? Object.entries(find('ConfigMap', configMap.name).data)
        : secret.items.map(({ key, path }) => [path, { 'mongodb-passwords': mongoPassword }[key]]);
      contents.forEach(([file, content]) => writeFileSync(join(folder, file), content));
      return [volume, folder];
    }),
  );

/** One run of the rendered container, as the arbitrary user OpenShift gives it. */
const purge = (env = {}, mongoPassword = password) => {
  const folders = writeVolumes(mongoPassword);
  const settings = {
    ...Object.fromEntries(container.env.map(({ name: key, value }) => [key, value])),
    ...env,
  };
  const { readOnlyRootFilesystem, capabilities } = container.securityContext;
  const [entrypoint, ...args] = container.command;
  const { status, stdout, stderr } = spawnSync(
    'docker',
    [
      ...['run', '--rm', '--platform', 'linux/amd64', '--network', name],
      ...['--user', '1005280000:0', `--read-only=${readOnlyRootFilesystem}`],
      ...capabilities.drop.flatMap((capability) => ['--cap-drop', capability]),
      ...['--memory', container.resources.limits.memory.replace('Mi', 'm')],
      ...container.volumeMounts.flatMap(({ name: volume, mountPath, subPath = '' }) => [
        '-v',
        `${join(folders[volume], subPath)}:${mountPath}:ro`,
      ]),
      ...Object.entries(settings).flatMap(([key, value]) => ['-e', `${key}=${value}`]),
      ...['--entrypoint', entrypoint, container.image, ...args],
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

test('its pods may reach MongoDB, and Form.io requests never reach them', () => {
  const matches = (selector, labels) =>
    Object.entries(selector).every(([key, value]) => labels[key] === value);
  const { spec: policy } = find('NetworkPolicy', `${RELEASE}-formio-purge`);
  const [{ from, ports }] = policy.ingress;

  // The labels of the MongoDB release's pods.
  assert.deepEqual(policy.podSelector.matchLabels, {
    'app.kubernetes.io/name': 'mongodb',
    'app.kubernetes.io/instance': `${RELEASE}-mongodb`,
  });
  assert.ok(matches(from[0].podSelector.matchLabels, podMetadata.labels));
  assert.deepEqual(ports, [{ port: 27017, protocol: 'TCP' }]);
  assert.ok(!matches(find('Service', `${RELEASE}-formio`).spec.selector, podMetadata.labels));
});

test('a PR environment, which uses the Form.io of dev, has no purge', () => {
  const names = render('soba-pr-1', 'pr').map(({ metadata }) => metadata.name);

  assert.ok(names.includes('soba-pr-1-backend'), names.join());
  assert.deepEqual(
    names.filter((objectName) => objectName.includes('purge')),
    [],
  );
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
