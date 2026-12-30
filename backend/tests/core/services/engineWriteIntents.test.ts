import { FormService } from '../../../src/core/services/formService';
import { FormVersionService } from '../../../src/core/services/formVersionService';
import { SubmissionService } from '../../../src/core/services/submissionService';
import { copyDocumentTemplates } from '../../../src/core/db/repos/documentTemplateRepo';
import { ValidationError } from '../../../src/core/errors';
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

const createAdapter = jest.mocked(registry.createFormEngineAdapter);
const copyTemplates = jest.mocked(copyDocumentTemplates);

const actor = { workspaceId: 'ws1', actorId: 'a1', actorDisplayLabel: 'Author' };
const databaseDown = new Error('Connection terminated');

let engine: FakeFormEngine;
const intents = () => [...store.intents.values()];
const schemaIntent = (key: string, writeCount: number) =>
  expect.objectContaining({ kind: 'schema', key, engineCode: 'formio-v5', writeCount });
const submissionIntent = (key: string, writeCount: number) =>
  expect.objectContaining({
    kind: 'submission',
    key,
    engineCode: 'formio-v5',
    engineFormRef: 'schema-1',
    submissionId: 's1',
    writeCount,
  });

/** A promise and the function that settles it, for holding an engine write open. */
const gate = () => {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { opened, open };
};

beforeEach(() => {
  jest.clearAllMocks();
  store.reset();
  engine = new FakeFormEngine();
  createAdapter.mockReturnValue(engine);
});

const formInput = { ...actor, id: 'f1', versionId: 'v1', name: 'Permit' };
const createForm = () => new FormService().create(formInput);

const seedForm = async () => {
  await createForm();
  expect(intents()).toEqual([]);
};

describe('form create', () => {
  it('commits its intent before the engine write and removes it with the rows', async () => {
    let duringWrite: unknown[] = [];
    engine.beforeStore = () => {
      duringWrite = intents();
    };

    await createForm();

    expect(duringWrite).toEqual([schemaIntent('v1', 1)]);
    expect(store.versions.get('v1')?.engineSchemaRef).toBe('schema-1');
    expect(intents()).toEqual([]);
  });

  it('leaves its intent when the commit fails after the engine write', async () => {
    store.failNextCommit = databaseDown;

    await expect(createForm()).rejects.toThrow(databaseDown);

    expect(store.versions.size).toBe(0);
    expect(engine.schemas.size).toBe(1);
    expect(intents()).toEqual([schemaIntent('v1', 1)]);
  });

  it('leaves its intent when another form takes the name first', async () => {
    engine.beforeStore = () => {
      store.forms.set('other', { id: 'other', name: 'Permit' });
    };

    await expect(createForm()).rejects.toMatchObject({ statusCode: 409 });

    expect(intents()).toEqual([schemaIntent('v1', 1)]);
  });

  it.each([
    ['stored nothing', () => (engine.beforeStore = () => Promise.reject(databaseDown)), 0],
    ['stored the document', () => (engine.afterStore = () => Promise.reject(databaseDown)), 1],
  ])('leaves its intent when the engine call fails, having %s', async (_label, fail, documents) => {
    fail();

    await expect(createForm()).rejects.toThrow(databaseDown);

    expect(engine.schemas.size).toBe(documents);
    expect(intents()).toEqual([schemaIntent('v1', 1)]);
  });

  it('keeps the intent of a retry that commits, as the first write may still land', async () => {
    store.failNextCommit = databaseDown;
    await expect(createForm()).rejects.toThrow(databaseDown);

    await expect(createForm()).resolves.toMatchObject({ created: true });

    expect(intents()).toEqual([schemaIntent('v1', 2)]);
  });

  it('records nothing for a replay', async () => {
    await seedForm();

    await expect(createForm()).resolves.toMatchObject({ created: false });

    expect(intents()).toEqual([]);
  });

  it('keeps the intent of two creates that overlap, and discards the losing document', async () => {
    const { opened, open } = gate();
    engine.beforeStore = () => opened;
    const creates = [createForm(), createForm()];
    await new Promise((resolve) => setImmediate(resolve));
    open();

    const results = await Promise.all(creates);

    expect(results.map(({ created }) => created).sort()).toEqual([false, true]);
    expect([...engine.schemas.keys()]).toEqual([store.versions.get('v1')?.engineSchemaRef]);
    expect(intents()).toEqual([schemaIntent('v1', 2)]);
  });

  it('writes no engine document when the intent is not recorded', async () => {
    store.failIntents = databaseDown;

    await expect(createForm()).rejects.toThrow(databaseDown);

    expect(engine.schemas.size).toBe(0);
  });

  it('records nothing for an engine that cannot write schemas', async () => {
    createAdapter.mockReturnValue({});

    await expect(createForm()).rejects.toThrow('does not support schema provisioning');

    expect(intents()).toEqual([]);
  });
});

describe('draft create', () => {
  const createDraft = () =>
    new FormVersionService().createDraft({
      ...actor,
      id: 'v2',
      formId: 'f1',
      fromFormVersionId: 'v1',
    });

  beforeEach(seedForm);

  it('removes its intent with the version row', async () => {
    await expect(createDraft()).resolves.toMatchObject({ created: true });

    expect(store.versions.get('v2')?.engineSchemaRef).toBe('schema-2');
    expect(intents()).toEqual([]);
  });

  it('leaves its intent when its transaction fails', async () => {
    copyTemplates.mockRejectedValueOnce(databaseDown);

    await expect(createDraft()).rejects.toThrow(databaseDown);

    expect(store.versions.has('v2')).toBe(false);
    expect(intents()).toEqual([schemaIntent('v2', 1)]);
  });
});

describe('form version save', () => {
  it.each([
    ['saved', () => undefined],
    [
      'not committed',
      () => (engine.beforeStore = () => void (store.failNextCommit = databaseDown)),
    ],
  ])('records nothing when %s', async (_label, arrange) => {
    await seedForm();
    const written = jest.spyOn(engine, 'upsertSchema');
    arrange();

    await new FormVersionService()
      .provision({
        ...actor,
        formVersionId: 'v1',
        schema: { components: [] },
        baseRevisionNo: 0,
      })
      .catch(() => undefined);

    expect(written).toHaveBeenCalledTimes(1);
    expect(intents()).toEqual([]);
  });
});

const service = new SubmissionService();
const write = {
  ...actor,
  submissionId: 's1',
  data: { name: 'Made up' },
  revisionId: 'r1',
  baseRevisionId: 'r0',
};
const seedSubmission = (workflowState: string, id = 's1') =>
  store.submissions.set(id, {
    id,
    workspaceId: 'ws1',
    formId: 'f1',
    formVersionId: 'v1',
    workflowState,
    headRevisionId: 'r0',
    engineSyncStatus: 'ready',
  });
const headMoves = () => {
  store.submissions.set('s1', { ...store.submissions.get('s1')!, headRevisionId: 'r9' });
};

describe('submission write', () => {
  beforeEach(async () => {
    await seedForm();
    seedSubmission('draft');
  });

  it.each(['save', 'submit'] as const)(
    '%s commits its intent before the engine write and removes it with the revision',
    async (method) => {
      let duringWrite: unknown[] = [];
      engine.beforeStore = () => {
        duringWrite = intents();
      };

      await service[method](write);

      expect(duringWrite).toEqual([submissionIntent('r1', 1)]);
      expect(store.revisions.get('r1')?.afterEngineSubmissionRef).toBe('submission-2');
      expect(intents()).toEqual([]);
    },
  );

  it('removes the intent of a write kept off the current chain', async () => {
    engine.beforeStore = headMoves;

    await expect(service.save(write)).resolves.toMatchObject({ revision: { status: 'pending' } });

    expect(intents()).toEqual([]);
  });

  it('leaves its intent when the commit fails after the engine write', async () => {
    store.failNextCommit = databaseDown;

    await expect(service.save(write)).rejects.toThrow(databaseDown);

    expect(store.revisions.size).toBe(0);
    expect(engine.submissions.size).toBe(1);
    expect(intents()).toEqual([submissionIntent('r1', 1)]);
  });

  it('keeps the intent when a slow write stores its document after its retry committed', async () => {
    const { opened, open } = gate();
    engine.beforeStore = () => opened;
    const slow = service.save(write);
    await new Promise((resolve) => setImmediate(resolve));
    engine.beforeStore = () => undefined;
    await service.save(write);
    open();
    await slow;

    expect(engine.submissions.size).toBe(2);
    expect(intents()).toEqual([submissionIntent('r1', 2)]);
  });

  it('records nothing for a replay', async () => {
    await service.save(write);

    await service.save(write);

    expect(engine.submissions.size).toBe(1);
    expect(intents()).toEqual([]);
  });

  it('leaves its intent when the engine rejects the answers', async () => {
    engine.beforeStore = () => Promise.reject(new ValidationError('Form engine rejected the data'));

    await expect(service.submit(write)).rejects.toMatchObject({ statusCode: 400 });

    expect(engine.submissions.size).toBe(0);
    expect(intents()).toEqual([submissionIntent('r1', 1)]);
  });

  it('leaves its intent when the engine form goes during the write', async () => {
    engine.beforeStore = () => engine.deleteSchema('schema-1');

    await expect(service.save(write)).rejects.toMatchObject({ code: 'engine_document_missing' });

    expect(engine.submissions.size).toBe(0);
    expect(intents()).toEqual([submissionIntent('r1', 1)]);
  });

  it('writes nothing, and leaves the submission as it was, when the intent is not recorded', async () => {
    store.failIntents = databaseDown;

    await expect(service.save(write)).rejects.toThrow(databaseDown);

    expect(engine.submissions.size).toBe(0);
    expect(store.submissions.get('s1')?.engineSyncStatus).toBe('ready');
  });
});

describe('a revision id that a write to another submission has used', () => {
  const other = { ...write, submissionId: 's2' };
  const failed = async () => {
    store.failNextCommit = databaseDown;
    await expect(service.save(write)).rejects.toThrow(databaseDown);
    return () => Promise.resolve();
  };
  const inFlight = async () => {
    const { opened, open } = gate();
    engine.afterStore = () => opened;
    const saved = service.save(write);
    await new Promise((resolve) => setImmediate(resolve));
    return async () => {
      open();
      await saved;
    };
  };

  it.each([
    ['save', 'failed', 'draft', failed],
    ['submit', 'failed', 'draft', failed],
    ['editAsStaff', 'failed', 'submitted', failed],
    ['save', 'is in flight', 'draft', inFlight],
  ] as const)(
    'is refused by %s before the engine write when that write %s',
    async (method, _label, workflowState, first) => {
      await seedForm();
      seedSubmission('draft');
      seedSubmission(workflowState, 's2');
      const finish = await first();

      await expect(service[method](other)).rejects.toMatchObject({
        statusCode: 409,
        code: 'revision_id_taken',
      });

      expect(engine.submissions.size).toBe(1);
      expect(intents()).toEqual([submissionIntent('r1', 1)]);
      expect(store.submissions.get('s2')?.engineSyncStatus).toBe('ready');
      await finish();
    },
  );
});

describe('staff edit', () => {
  beforeEach(async () => {
    await seedForm();
    seedSubmission('submitted');
  });

  it('commits its intent before the engine write and removes it with the revision', async () => {
    let duringWrite: unknown[] = [];
    engine.beforeStore = () => {
      duringWrite = intents();
    };

    await service.editAsStaff(write);

    expect(duringWrite).toEqual([submissionIntent('r1', 1)]);
    expect(store.submissions.get('s1')?.engineSubmissionRef).toBe('submission-2');
    expect(intents()).toEqual([]);
  });

  it('writes no engine document when the intent is not recorded', async () => {
    store.failIntents = databaseDown;

    await expect(service.editAsStaff(write)).rejects.toThrow(databaseDown);

    expect(engine.submissions.size).toBe(0);
  });

  it('leaves its intent when the answers change during the engine write', async () => {
    engine.beforeStore = headMoves;

    await expect(service.editAsStaff(write)).rejects.toMatchObject({ code: 'data_changed' });

    expect(engine.submissions.size).toBe(1);
    expect(intents()).toEqual([submissionIntent('r1', 1)]);
  });

  it('records nothing when it is refused before the engine write', async () => {
    headMoves();

    await expect(service.editAsStaff(write)).rejects.toMatchObject({ code: 'data_changed' });

    expect(engine.submissions.size).toBe(0);
    expect(intents()).toEqual([]);
  });
});
