// Load a public form with anonymous uploads, submits, or both. No dependencies; see
// docs/capacity.md for how to run it and read the result.
//
// Usage: node scripts/load/submit-load.mjs --base-url <url> --form <id> [options]
//   --base-url     API base with its path, e.g. http://localhost:4000/chefs
//   --form         id of a published form open to the public
//   --mode         uploads, submits or both (default both)
//   --concurrency  requests kept in flight, for each of uploads and submits (default 50)
//   --seconds      how long to keep starting requests (default 60)
//   --file-mb      size of each uploaded file; use FILES_MAX_FILE_SIZE_MB (default 10)
//   --answers      answers for the form, as JSON; the default fits the dev data form
//                  "Organization registration"
//   --answers-mb   size of each submit: the rows of the answers' first list are repeated up to it
//                  (default 0.1)
//
// Exits 1 when nothing succeeds, or anything fails other than an upload refused as busy.
import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';

const MB = 1024 * 1024;
const BUSY = '503 upload_busy';

const DEFAULT_ANSWERS = {
  legalName: 'Cedar Valley Co-op',
  region: 'interior',
  contacts: [{ contactName: 'Rae Okonjo', contactEmail: 'raeokonjo@example.test' }],
};

const { values: options } = parseArgs({
  options: {
    'base-url': { type: 'string' },
    form: { type: 'string' },
    mode: { type: 'string', default: 'both' },
    concurrency: { type: 'string', default: '50' },
    seconds: { type: 'string', default: '60' },
    'file-mb': { type: 'string', default: '10' },
    answers: { type: 'string' },
    'answers-mb': { type: 'string', default: '0.1' },
  },
});

const fail = (message) => {
  console.error(message);
  process.exit(2);
};

const positive = (name) => {
  const value = Number(options[name]);
  return value > 0 ? value : fail(`--${name} must be a positive number`);
};

if (!options['base-url'] || !options.form) fail('--base-url and --form are required');
if (!['uploads', 'submits', 'both'].includes(options.mode)) {
  fail('--mode must be uploads, submits or both');
}

const api = `${options['base-url'].replace(/\/$/, '')}/api/v1`;
const concurrency = positive('concurrency');
const seconds = positive('seconds');
// One byte under, as a file of exactly the limit is refused.
const fileBytes = positive('file-mb') * MB - 1;
const answersBytes = positive('answers-mb') * MB;

/** A version 7 UUID, the only kind the API accepts for ids a client creates. */
const uuidv7 = () => {
  const time = Date.now().toString(16).padStart(12, '0');
  return `${time.slice(0, 8)}-${time.slice(8)}-7${randomUUID().slice(15)}`;
};

/** The size of a value as a JSON body, in bytes. */
const jsonBytes = (value) => Buffer.byteLength(JSON.stringify(value));

/** The answers with the rows of their first list repeated until the JSON is about `bytes` long. */
const growAnswers = (answers, bytes) => {
  const [key, rows] = Object.entries(answers).find(([, value]) => Array.isArray(value)) ?? [];
  if (!rows?.length) return answers;
  const rowBytes = jsonBytes(rows) / rows.length;
  const count = Math.max(rows.length, Math.floor(bytes / rowBytes));
  return { ...answers, [key]: Array.from({ length: count }, (_, i) => rows[i % rows.length]) };
};

const answers = growAnswers(
  options.answers ? JSON.parse(options.answers) : DEFAULT_ANSWERS,
  answersBytes,
);
const fileBody = new Blob([randomBytes(fileBytes - 16)]);

/** A failed answer, as its status and the API's error code. */
class Refused extends Error {}

const call = async (path, init) => {
  const response = await fetch(`${api}${path}`, init);
  const text = await response.text();
  if (response.ok) return text ? JSON.parse(text) : undefined;
  let code = '';
  try {
    code = JSON.parse(text).code ?? '';
  } catch {
    // Not from the API: a proxy's error page.
  }
  throw new Refused(`${response.status} ${code}`.trim());
};

const postJson = (path, body) =>
  call(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

const openSubmission = () =>
  postJson('/submit/submissions', { id: uuidv7(), formId: options.form });

/**
 * Upload one file to its own submission, then delete it so storage does not fill. A refused upload
 * leaves its submission for the next try.
 */
const makeUpload = () => {
  let submission;
  return async () => {
    submission ??= await openSubmission();
    const form = new FormData();
    // Unique content: the virus scanner answers from a cache for a file it has seen.
    form.append('file', new Blob([randomBytes(16), fileBody]), 'load-test.dat');
    const file = await call(`/files?submissionId=${submission.id}`, { method: 'POST', body: form });
    submission = undefined;
    await call(`/files/${file.id}`, { method: 'DELETE' });
  };
};

const makeSubmit = () => async () => {
  const submission = await openSubmission();
  await postJson(`/submit/submissions/${submission.id}/submit`, {
    data: answers,
    revisionId: uuidv7(),
    baseRevisionId: submission.headRevisionId,
  });
};

/** What went wrong; waits a second first when nothing answered, as while the pod restarts. */
const outcomeOf = async (error) => {
  if (error instanceof Refused) return error.message;
  await delay(1000);
  return `no answer: ${error.cause?.code ?? error.cause?.message ?? error.message}`;
};

/** Keep `concurrency` actions going until `end`; resolves with the count of each outcome. */
const run = async (makeAction, end) => {
  const counts = {};
  const repeat = async (action) => {
    if (Date.now() >= end) return;
    const outcome = await action().then(() => 'ok', outcomeOf);
    counts[outcome] = (counts[outcome] ?? 0) + 1;
    await repeat(action);
  };
  await Promise.all(Array.from({ length: concurrency }, () => repeat(makeAction())));
  return counts;
};

const answersMb = (jsonBytes(answers) / MB).toFixed(2);
const actions = [
  { name: 'uploads', makeAction: makeUpload, size: `${options['file-mb']} MB files` },
  { name: 'submits', makeAction: makeSubmit, size: `${answersMb} MB of answers` },
].filter(({ name }) => options.mode === 'both' || options.mode === name);
for (const { name, size } of actions) {
  console.log(`${name}: ${concurrency} at once for ${seconds}s, ${size}`);
}
const end = Date.now() + seconds * 1000;
const results = await Promise.all(
  actions.map(async ({ name, makeAction }) => ({ name, counts: await run(makeAction, end) })),
);

let failed = false;
for (const { name, counts } of results) {
  const { ok = 0, [BUSY]: busy = 0, ...others } = counts;
  if (ok === 0) failed = true;
  console.log(`${name}: ${ok} succeeded, ${busy} refused as busy`);
  for (const [outcome, count] of Object.entries(others)) {
    failed = true;
    console.log(`  ${count} x ${outcome}`);
  }
}
process.exit(failed ? 1 : 0);
