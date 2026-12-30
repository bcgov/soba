import type { Logger } from 'pino';
import { sweepEngineWrites } from '../../../src/core/services/engineSweep';
import { FormService } from '../../../src/core/services/formService';
import { FormVersionService } from '../../../src/core/services/formVersionService';
import { SubmissionService } from '../../../src/core/services/submissionService';
import * as registry from '../../../src/core/integrations/form-engine/FormEngineRegistry';
import { FakeFormEngine } from '../integrations/form-engine/fakeFormEngine';
import { store } from './fakeEngineWriteStore';

// A declaration, so the mocks below can call it while the imports load.
function mockStore() {
  return jest.requireActual<typeof import('./fakeEngineWriteStore')>('./fakeEngineWriteStore')
    .store;
}

jest.mock('../../../src/core/db/client', () => ({
  db: { transaction: (run: never) => mockStore().transaction(run) },
}));
jest.mock('../../../src/core/db/repos/engineWriteIntentRepo', () => mockStore().intentRepo);
jest.mock('../../../src/core/db/repos/formRepo', () => mockStore().formRepo);
jest.mock('../../../src/core/db/repos/formVersionRepo', () => mockStore().versionRepo);
jest.mock('../../../src/core/db/repos/submissionRepo', () => mockStore().submissionRepo);
jest.mock('../../../src/core/db/repos/workspaceRepo', () => ({
  isWorkspaceDisclaimerAccepted: async () => true,
}));
jest.mock('../../../src/core/db/repos/documentTemplateRepo', () => ({
  copyDocumentTemplates: jest.fn(),
}));
jest.mock('../../../src/features/form-settings/create', () => ({ createFormSettings: jest.fn() }));
jest.mock('../../../src/core/services/featureAvailabilityService', () => ({
  isFeatureAvailable: async () => false,
}));
jest.mock('../../../src/core/integrations/form-engine/FormEngineRegistry', () => ({
  createFormEngineAdapter: jest.fn(),
  getFormEnginePlugins: () => [{ code: 'formio-v5' }],
  resolveFormEnginePlugin: jest.fn(),
}));

const SECRET = 'made-up answer';
const settings = { intervalMs: 300_000, graceMs: 3_600_000, batch: 50 };
const actor = { workspaceId: 'ws1', actorId: 'a1', actorDisplayLabel: 'Author' };
const databaseDown = new Error('Connection terminated');
const formInput = { ...actor, id: 'f1', versionId: 'v1', name: 'Permit' };
const answers = {
  ...actor,
  submissionId: 's1',
  revisionId: 'r1',
  baseRevisionId: 'r0',
  data: { name: SECRET },
};
/** What the engine answers a rejected call with: a message that repeats the answers. */
const rejection = (status: number) =>
  Object.assign(new Error(`Formio API ${status}: ${SECRET}`), { name: 'FormioApiError', status });

const log = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
let engine: FakeFormEngine;
let stopping: AbortController;

const intents = () => [...store.intents.values()];
const createForm = () => new FormService().create(formInput);
const submissions = new SubmissionService();
const sweep = (batch = settings.batch) =>
  sweepEngineWrites({ ...settings, batch }, log as unknown as Logger, stopping.signal);
/** A sweep once every intent so far is past the grace period. */
const sweepLater = (batch?: number) => {
  store.age(settings.graceMs + 1);
  return sweep(batch);
};
const failCommit = async (write: () => Promise<unknown>) => {
  store.failNextCommit = databaseDown;
  await expect(write()).rejects.toThrow(databaseDown);
};
const seedSubmission = async (workflowState: string) => {
  await createForm();
  store.submissions.set('s1', {
    id: 's1',
    workspaceId: 'ws1',
    formId: 'f1',
    formVersionId: 'v1',
    workflowState,
    headRevisionId: 'r0',
    engineSubmissionRef: 'submission-0',
    engineSyncStatus: 'ready',
  });
};
/** Holds an engine call until its signal ends it, as a server that does not answer does. */
const hang = (signal?: AbortSignal) =>
  new Promise<never>((_resolve, reject) => {
    signal?.addEventListener('abort', () => reject(new Error('Formio request timed out')));
  });

beforeEach(() => {
  jest.clearAllMocks();
  store.reset();
  engine = new FakeFormEngine();
  stopping = new AbortController();
  jest.mocked(registry.createFormEngineAdapter).mockReturnValue(engine);
});
afterEach(() => {
  delete process.env.DB_LOCK_TIMEOUT_MS;
});

describe('a write whose rows were not committed', () => {
  it('has the schema of a form create deleted', async () => {
    await failCommit(createForm);

    await sweepLater();

    expect(engine.schemas.size).toBe(0);
    expect(intents()).toEqual([]);
    expect(log.info).toHaveBeenCalledWith(
      { kind: 'schema', key: 'v1', engineRef: 'schema-1', workspaceId: 'ws1' },
      'Unused form engine document deleted',
    );
  });

  it('has the schema of a draft create deleted, and no other', async () => {
    await createForm();
    const draft = { ...actor, formId: 'f1', id: 'v2' };
    await failCommit(() => new FormVersionService().createDraft(draft));

    await sweepLater();

    expect([...engine.schemas.keys()]).toEqual(['schema-1']);
    expect(intents()).toEqual([]);
  });

  it('has the answers of a submission write deleted', async () => {
    await seedSubmission('draft');
    await failCommit(() => submissions.submit(answers));

    await sweepLater();

    expect(engine.submissions.size).toBe(0);
    expect(intents()).toEqual([]);
  });

  it('has the answers of a refused staff edit deleted', async () => {
    await seedSubmission('submitted');
    engine.beforeStore = () => {
      store.submissions.set('s1', { ...store.submissions.get('s1')!, headRevisionId: 'r9' });
    };
    await expect(submissions.editAsStaff(answers)).rejects.toMatchObject({ statusCode: 409 });
    expect(engine.submissions.size).toBe(1);

    await sweepLater();

    expect(engine.submissions.size).toBe(0);
    expect(intents()).toEqual([]);
  });

  it('has its answers deleted when another submission committed its revision id', async () => {
    await seedSubmission('draft');
    await new FormService().create({ ...formInput, id: 'f2', versionId: 'v2', name: 'Other' });
    const first = store.submissions.get('s1')!;
    store.submissions.set('s2', { ...first, id: 's2', formId: 'f2', formVersionId: 'v2' });
    // The other write starts and commits after this one's checks, before this one's intent.
    const record = store.intentRepo.recordEngineWriteIntent;
    jest
      .spyOn(store.intentRepo, 'recordEngineWriteIntent')
      .mockImplementationOnce(async (write) => {
        await submissions.save(answers);
        return record(write);
      });
    await expect(submissions.save({ ...answers, submissionId: 's2' })).rejects.toMatchObject({
      code: 'revision_id_taken',
    });
    expect(engine.submissions.size).toBe(2);

    await sweepLater();

    expect([...engine.submissions.keys()]).toEqual([
      store.revisions.get('r1')?.afterEngineSubmissionRef,
    ]);
    expect(intents()).toEqual([]);
    expect(log.error).not.toHaveBeenCalled();
  });

  it('is left alone within the grace period', async () => {
    await failCommit(createForm);
    store.age(settings.graceMs - 60_000);

    await sweep();

    expect(engine.schemas.size).toBe(1);
    expect(intents()).toHaveLength(1);
  });

  it('counts as having no documents when the engine no longer has its form', async () => {
    await seedSubmission('draft');
    await failCommit(() => submissions.submit(answers));
    await engine.deleteSchema('schema-1');

    await sweepLater();

    expect(intents()).toEqual([]);
    expect(log.error).not.toHaveBeenCalled();
  });
});

describe('a write whose rows were committed', () => {
  it('keeps its document when the late document of an earlier attempt goes', async () => {
    await seedSubmission('draft');
    await failCommit(() => submissions.save(answers));
    await submissions.save(answers);
    engine.submissions.set('late', { engineFormRef: 'schema-1', revisionId: 'r1', data: {} });

    await sweepLater();

    expect([...engine.submissions.keys()]).toEqual([
      store.revisions.get('r1')?.afterEngineSubmissionRef,
    ]);
    expect(intents()).toEqual([]);
  });

  it('keeps the schema its version holds when a second one with its name goes', async () => {
    await failCommit(createForm);
    await createForm();
    engine.schemas.set('second', { formVersionId: 'v1', schema: {} });

    await sweepLater();

    expect([...engine.schemas.keys()]).toEqual([store.versions.get('v1')?.engineSchemaRef]);
    expect(intents()).toEqual([]);
  });

  it('keeps every schema of a version that has none yet', async () => {
    await failCommit(createForm);
    store.versions.set('v1', { id: 'v1', engineSchemaRef: null });

    await sweepLater();

    expect(engine.schemas.size).toBe(1);
    expect(intents()).toEqual([]);
  });
});

describe('a committed write whose document is missing', () => {
  const missing = {
    kind: 'submission',
    key: 'r1',
    engineRef: 'submission-2',
    workspaceId: 'ws1',
  };
  beforeEach(async () => {
    await seedSubmission('draft');
    await failCommit(() => submissions.save(answers));
    await submissions.save(answers);
    engine.submissions.clear();
  });

  it('is reported, and its intent goes', async () => {
    await sweepLater();

    expect(log.error).toHaveBeenCalledWith(missing, expect.stringContaining('is missing'));
    expect(intents()).toEqual([]);
  });

  it('keeps a copy the engine still has, and its intent', async () => {
    engine.submissions.set('copy', { engineFormRef: 'schema-1', revisionId: 'r1', data: {} });

    await sweepLater();

    expect(log.error).toHaveBeenCalledWith(missing, expect.stringContaining('is missing'));
    expect([...engine.submissions.keys()]).toEqual(['copy']);
    expect(intents()).toMatchObject([
      { sweepAttempts: 1, lastError: 'referenced document missing' },
    ]);
  });
});

describe('an intent that cannot be settled', () => {
  beforeEach(async () => {
    await seedSubmission('draft');
    await failCommit(() => submissions.submit(answers));
  });

  it.each([
    ['list', 'listSubmissionRefs' as const],
    ['delete', 'deleteSubmission' as const],
  ])('counts a failed %s, never keeps the answers in it, and goes later', async (_label, call) => {
    const failing = jest.spyOn(engine, call).mockRejectedValue(rejection(502));

    await sweepLater();
    await sweep();

    expect(intents()).toMatchObject([{ sweepAttempts: 2, lastError: 'FormioApiError 502' }]);
    expect(log.warn).toHaveBeenLastCalledWith(
      {
        kind: 'submission',
        key: 'r1',
        workspaceId: 'ws1',
        sweepAttempts: 2,
        error: 'FormioApiError 502',
      },
      'Form engine write not swept',
    );
    failing.mockRestore();
    await sweep();

    expect(engine.submissions.size).toBe(0);
    expect(intents()).toEqual([]);
    const logged = [log.info, log.warn, log.error].flatMap((level) => level.mock.calls);
    expect(JSON.stringify(logged)).not.toContain(SECRET);
  });

  it('names the network error under a failed request', async () => {
    const refused = new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
    jest.spyOn(engine, 'listSubmissionRefs').mockRejectedValue(refused);

    await sweepLater();

    expect(intents()).toMatchObject([{ lastError: 'TypeError ECONNREFUSED' }]);
  });

  it('stays when its engine cannot list documents', async () => {
    engine.listSubmissionRefs = undefined as never;

    await sweepLater();

    expect(engine.submissions.size).toBe(1);
    expect(intents()).toMatchObject([
      { sweepAttempts: 1, lastError: 'engine cannot list and delete documents' },
    ]);
  });

  it('gives all the engine calls for it one budget, half the lock timeout', async () => {
    process.env.DB_LOCK_TIMEOUT_MS = '3000';
    const timeout = jest.spyOn(AbortSignal, 'timeout');
    const list = jest.spyOn(engine, 'listSubmissionRefs');
    const remove = jest.spyOn(engine, 'deleteSubmission');

    await sweepLater();

    expect(timeout.mock.calls).toEqual([[1500]]);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove.mock.calls[0][2]).toBe(list.mock.calls[0][2]);
    timeout.mockRestore();
  });

  it('is tried again later when the engine does not answer in time', async () => {
    process.env.DB_LOCK_TIMEOUT_MS = '100';
    jest
      .spyOn(engine, 'listSubmissionRefs')
      .mockImplementation((_form, _revision, signal) => hang(signal));

    await sweepLater();

    expect(intents()).toMatchObject([{ sweepAttempts: 1, lastError: 'engine timed out' }]);
  });

  it('still has time for its calls with no lock timeout', async () => {
    process.env.DB_LOCK_TIMEOUT_MS = '0';
    const list = engine.listSubmissionRefs.bind(engine);
    jest.spyOn(engine, 'listSubmissionRefs').mockImplementation(async (...call) => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return list(...call);
    });

    await sweepLater();

    expect(intents()).toEqual([]);
  });

  it('is left as it was when the sweep is stopped', async () => {
    jest.spyOn(engine, 'listSubmissionRefs').mockImplementation((_form, _revision, signal) => {
      setImmediate(() => stopping.abort());
      return hang(signal);
    });

    await sweepLater();

    expect(intents()).toMatchObject([{ sweepAttempts: 0, lastError: null }]);
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('does not hold back an intent tried fewer times', async () => {
    jest.spyOn(engine, 'listSubmissionRefs').mockRejectedValue(rejection(502));
    await sweepLater(1);
    await failCommit(() =>
      new FormVersionService().createDraft({ ...actor, formId: 'f1', id: 'v2' }),
    );

    await sweepLater(1);

    expect(intents()).toMatchObject([{ key: 'r1', sweepAttempts: 1 }]);
  });

  it('stays while its engine is not installed, reported once per sweep', async () => {
    const [intent] = intents();
    store.intents.set(intent.id, { ...intent, engineCode: 'gone' });
    store.intents.set('other', { ...intent, id: 'other', engineCode: 'gone' });

    await sweepLater();

    expect(intents()).toHaveLength(2);
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledWith({ engineCode: 'gone', intents: 2 }, expect.any(String));
  });
});

describe('sweeps and writes that overlap', () => {
  /** Holds the sweep in its delete until `finish`. */
  const heldSweep = async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const remove = engine.deleteSubmission.bind(engine);
    const deleting = new Promise<void>((resolve) => {
      jest.spyOn(engine, 'deleteSubmission').mockImplementation(async (form, ref) => {
        resolve();
        await held;
        await remove(form, ref);
      });
    });
    const swept = sweepLater();
    await deleting;
    return () => {
      release();
      return swept;
    };
  };

  beforeEach(async () => {
    await seedSubmission('draft');
    await failCommit(() => submissions.save(answers));
  });

  it('makes a retry wait for the delete, and keeps the document the retry writes', async () => {
    const finish = await heldSweep();
    const create = jest.spyOn(engine, 'createSubmission');

    const retry = submissions.save(answers);
    await new Promise((resolve) => setImmediate(resolve));
    expect(create).not.toHaveBeenCalled();
    await finish();
    await retry;

    expect([...engine.submissions.keys()]).toEqual([
      store.revisions.get('r1')?.afterEngineSubmissionRef,
    ]);
    expect(intents()).toEqual([]);
  });

  it('leaves an intent another pod is sweeping', async () => {
    const finish = await heldSweep();
    const list = jest.spyOn(engine, 'listSubmissionRefs');

    await sweep();

    expect(list).not.toHaveBeenCalled();
    await finish();
    expect(intents()).toEqual([]);
  });
});
