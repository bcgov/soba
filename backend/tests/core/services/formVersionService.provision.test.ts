import { FormVersionService } from '../../../src/core/services/formVersionService';
import * as versionRepo from '../../../src/core/db/repos/formVersionRepo';
import * as formRepo from '../../../src/core/db/repos/formRepo';
import * as registry from '../../../src/core/integrations/form-engine/FormEngineRegistry';

jest.mock('../../../src/core/db/client', () => ({
  db: { transaction: (cb: (tx: unknown) => unknown) => cb({}) },
}));

jest.mock('../../../src/core/db/repos/formVersionRepo', () => ({
  getFormVersionById: jest.fn(),
  lockFormVersion: jest.fn(),
  getCurrentFormVersion: jest.fn(),
  updateFormVersionDraft: jest.fn(),
  finishFormVersionProvisioning: jest.fn(),
  appendFormVersionRevision: jest.fn(),
  nextFormVersionNo: jest.fn(),
}));

jest.mock('../../../src/core/db/repos/formRepo', () => ({
  getFormById: jest.fn(),
  getFormEngineCodeForForm: jest.fn(),
}));

jest.mock('../../../src/core/integrations/form-engine/FormEngineRegistry', () => ({
  createFormEngineAdapter: jest.fn(),
}));

const getById = versionRepo.getFormVersionById as unknown as jest.Mock;
const updateDraft = versionRepo.updateFormVersionDraft as unknown as jest.Mock;
const lock = versionRepo.lockFormVersion as unknown as jest.Mock;
const getCurrent = versionRepo.getCurrentFormVersion as unknown as jest.Mock;
const finish = versionRepo.finishFormVersionProvisioning as unknown as jest.Mock;
const appendRevision = versionRepo.appendFormVersionRevision as unknown as jest.Mock;
const nextNo = versionRepo.nextFormVersionNo as unknown as jest.Mock;
const getFormById = formRepo.getFormById as unknown as jest.Mock;
const getEngineCode = formRepo.getFormEngineCodeForForm as unknown as jest.Mock;
const createAdapter = registry.createFormEngineAdapter as unknown as jest.Mock;

const actor = {
  workspaceId: 'ws1',
  actorId: 'actor-1',
  actorDisplayLabel: 'Author',
  formVersionId: 'v1',
  baseRevisionNo: 4,
};
const schema = { components: [] };
const CLAIMED_AT = new Date('2026-09-13T10:00:00.000Z');

const svc = new FormVersionService();

describe('FormVersionService provision/getSchema', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    updateDraft.mockResolvedValue({ id: 'v1', updatedAt: CLAIMED_AT });
    finish.mockResolvedValue({ id: 'v1', currentRevisionNo: 4 });
    appendRevision.mockResolvedValue({ id: 'v1', currentRevisionNo: 5 });
    getFormById.mockResolvedValue({ id: 'f1', name: 'My Form', formEngineCode: 'formio-v5' });
    getEngineCode.mockResolvedValue('formio-v5');
    // The locked row is the row the service read, at the base; v1 is the form's current version.
    lock.mockImplementation(async (workspaceId: string, id: string) => {
      const row = await getById(workspaceId, id);
      return row && { currentRevisionNo: 4, ...row };
    });
    getCurrent.mockResolvedValue({ id: 'v1' });
  });

  it('provision: provisions then marks ready with the engine ref', async () => {
    getById.mockResolvedValue({ id: 'v1', formId: 'f1', engineSchemaRef: null, state: 'draft' });
    const upsertSchema = jest.fn().mockResolvedValue({ engineRef: 'eng-1' });
    createAdapter.mockReturnValue({ upsertSchema });

    await svc.provision({ ...actor, schema });

    expect(createAdapter).toHaveBeenCalledWith('formio-v5');
    expect(upsertSchema).toHaveBeenCalledWith({
      formVersionId: 'v1',
      workspaceId: 'ws1',
      schema,
      title: 'My Form',
      signal: expect.any(AbortSignal),
    });
    expect(updateDraft).toHaveBeenCalledWith(
      'ws1',
      'v1',
      'Author',
      expect.objectContaining({ engineSyncStatus: 'provisioning' }),
      expect.anything(),
    );
    expect(finish).toHaveBeenCalledWith(
      'ws1',
      'v1',
      'Author',
      CLAIMED_AT,
      expect.objectContaining({
        engineSchemaRef: 'eng-1',
        engineSyncStatus: 'ready',
        engineSyncError: null,
      }),
      expect.anything(),
    );
    // A draft already has its number.
    expect(nextNo).not.toHaveBeenCalled();
    expect(finish.mock.calls[0][4]).not.toHaveProperty('versionNo');
  });

  it.each([
    ['older', 3],
    ['newer', 5],
  ])('provision: refuses a base %s than the locked row before writing', async (_, base) => {
    getById.mockResolvedValue({ id: 'v1', formId: 'f1', engineSchemaRef: 'eng-1', state: 'draft' });
    const upsertSchema = jest.fn();
    createAdapter.mockReturnValue({ upsertSchema });

    await expect(svc.provision({ ...actor, baseRevisionNo: base, schema })).rejects.toMatchObject({
      statusCode: 409,
      code: 'schema_changed',
    });

    expect(upsertSchema).not.toHaveBeenCalled();
    expect(updateDraft).not.toHaveBeenCalled();
    expect(finish).not.toHaveBeenCalled();
    expect(appendRevision).not.toHaveBeenCalled();
  });

  it('provision: a save still running is reported as such, whatever the base', async () => {
    getById.mockResolvedValue({
      id: 'v1',
      formId: 'f1',
      state: 'draft',
      engineSyncStatus: 'provisioning',
      updatedAt: new Date(),
    });

    const refused = svc.provision({ ...actor, baseRevisionNo: 3, schema });
    await expect(refused).rejects.toThrow('Form version schema is already being saved');
    await expect(refused).rejects.toMatchObject({ statusCode: 409, code: undefined });
  });

  it('provision: a completed save adds a revision and answers with its number', async () => {
    getById.mockResolvedValue({ id: 'v1', formId: 'f1', engineSchemaRef: 'eng-1', state: 'draft' });
    createAdapter.mockReturnValue({
      upsertSchema: jest.fn().mockResolvedValue({ engineRef: 'eng-1' }),
    });

    await expect(svc.provision({ ...actor, schema })).resolves.toMatchObject({
      currentRevisionNo: 5,
    });

    expect(appendRevision).toHaveBeenCalledTimes(1);
    expect(appendRevision).toHaveBeenCalledWith(
      {
        workspaceId: 'ws1',
        formVersionId: 'v1',
        actorId: 'actor-1',
        actorDisplayLabel: 'Author',
        eventType: 'save_schema',
      },
      expect.anything(),
    );
    // The transaction that marked the version ready. Each one is a new object, so compare identity.
    expect(appendRevision.mock.calls[0][1]).toBe(finish.mock.calls[0][5]);
  });

  // The opened version showed 2, but another version took 2 while it was being edited.
  it('provision: saving an opened version makes it a draft under the next free number', async () => {
    getById.mockResolvedValue({
      id: 'v1',
      workspaceId: 'ws1',
      formId: 'f1',
      versionNo: 2,
      engineSchemaRef: null,
      state: 'opened',
    });
    nextNo.mockResolvedValue(3);
    createAdapter.mockReturnValue({
      upsertSchema: jest.fn().mockResolvedValue({ engineRef: 'eng-1' }),
    });

    await svc.provision({ ...actor, schema });

    expect(nextNo).toHaveBeenCalledWith('ws1', 'f1', expect.anything());
    expect(finish).toHaveBeenCalledWith(
      'ws1',
      'v1',
      'Author',
      CLAIMED_AT,
      expect.objectContaining({ state: 'draft', versionNo: 3, engineSyncStatus: 'ready' }),
      expect.anything(),
    );
  });

  // An opened version is not current, so the current-version check would refuse every first save.
  it('provision: saves an opened version that is not the current one', async () => {
    getById.mockResolvedValue({ id: 'v2', formId: 'f1', engineSchemaRef: null, state: 'opened' });
    getCurrent.mockResolvedValue({ id: 'v1' });
    nextNo.mockResolvedValue(2);
    createAdapter.mockReturnValue({
      upsertSchema: jest.fn().mockResolvedValue({ engineRef: 'eng-2' }),
    });

    await expect(svc.provision({ ...actor, formVersionId: 'v2', schema })).resolves.toBeDefined();
  });

  // The version stays opened, so it stays out of the history until a save lands.
  it('provision: a failed save leaves the state alone', async () => {
    getById.mockResolvedValue({ id: 'v1', formId: 'f1', engineSchemaRef: null, state: 'opened' });
    createAdapter.mockReturnValue({
      upsertSchema: jest.fn().mockRejectedValue(new Error('bad schema')),
    });

    await expect(svc.provision({ ...actor, schema })).rejects.toThrow(/bad schema/);

    expect(finish).toHaveBeenCalledWith(
      'ws1',
      'v1',
      'Author',
      CLAIMED_AT,
      expect.not.objectContaining({ state: expect.anything() }),
    );
    expect(updateDraft).not.toHaveBeenCalledWith(
      'ws1',
      'v1',
      'Author',
      expect.objectContaining({ state: expect.anything() }),
      expect.anything(),
    );
  });

  it('provision: on engine reject, records error status and rethrows', async () => {
    getById.mockResolvedValue({ id: 'v1', formId: 'f1', engineSchemaRef: null, state: 'draft' });
    const upsertSchema = jest.fn().mockRejectedValue(new Error('bad schema'));
    createAdapter.mockReturnValue({ upsertSchema });

    await expect(svc.provision({ ...actor, schema })).rejects.toThrow(/bad schema/);

    expect(finish).toHaveBeenCalledWith(
      'ws1',
      'v1',
      'Author',
      CLAIMED_AT,
      expect.objectContaining({ engineSyncStatus: 'error', engineSyncError: 'bad schema' }),
    );
    expect(appendRevision).not.toHaveBeenCalled();
  });

  // A save taken over by a later one must not record its outcome over the later one's.
  it('provision: reports a conflict when another save took the version over', async () => {
    getById.mockResolvedValue({ id: 'v1', formId: 'f1', engineSchemaRef: null, state: 'draft' });
    createAdapter.mockReturnValue({
      upsertSchema: jest.fn().mockResolvedValue({ engineRef: 'eng-1' }),
    });
    finish.mockResolvedValue(null);

    await expect(svc.provision({ ...actor, schema })).rejects.toMatchObject({ statusCode: 409 });
    expect(finish).toHaveBeenCalledTimes(1);
    expect(appendRevision).not.toHaveBeenCalled();
  });

  // Reading it on the pool would hold a second connection while the transaction holds one.
  it('provision: reads the form through the transaction that locks the version', async () => {
    getById.mockResolvedValue({ id: 'v1', formId: 'f1', engineSchemaRef: null, state: 'draft' });
    createAdapter.mockReturnValue({
      upsertSchema: jest.fn().mockResolvedValue({ engineRef: 'eng-1' }),
    });

    await svc.provision({ ...actor, schema });

    expect(getFormById).toHaveBeenCalledTimes(1);
    expect(getFormById.mock.calls[0][2]).toBe(lock.mock.calls[0][2]);
    expect(getEngineCode).not.toHaveBeenCalled();
  });

  it('provision: rejects when the form is missing', async () => {
    getById.mockResolvedValue({ id: 'v1', formId: 'f1', engineSchemaRef: null, state: 'draft' });
    getFormById.mockResolvedValue(null);

    await expect(svc.provision({ ...actor, schema })).rejects.toThrow(/form engine/i);
    expect(updateDraft).not.toHaveBeenCalled();
  });

  // The row is read first, so a save landing in between pairs a newer schema with an older number,
  // never the reverse.
  it('getSchema: reads from the engine by ref, with the number of the row read before it', async () => {
    getById.mockResolvedValue({
      id: 'v1',
      formId: 'f1',
      engineSchemaRef: 'eng-1',
      currentRevisionNo: 4,
    });
    const readSchema = jest.fn().mockResolvedValue({ components: ['x'] });
    createAdapter.mockReturnValue({ readSchema });

    const result = await svc.getSchema({ workspaceId: 'ws1', formVersionId: 'v1' });

    expect(readSchema).toHaveBeenCalledWith('eng-1');
    expect(result).toEqual({ schema: { components: ['x'] }, currentRevisionNo: 4 });
    expect(getById.mock.invocationCallOrder[0]).toBeLessThan(
      readSchema.mock.invocationCallOrder[0],
    );
  });

  it('getSchema: returns null when the version has no engine ref', async () => {
    getById.mockResolvedValue({ id: 'v1', formId: 'f1', engineSchemaRef: null, state: 'draft' });

    const result = await svc.getSchema({ workspaceId: 'ws1', formVersionId: 'v1' });

    expect(result).toBeNull();
    expect(createAdapter).not.toHaveBeenCalled();
  });

  it('provision: throws NotFoundError when the version is missing', async () => {
    getById.mockResolvedValue(null);
    await expect(svc.provision({ ...actor, schema })).rejects.toThrow(/not found/i);
    expect(updateDraft).not.toHaveBeenCalled();
  });

  it('provision: throws when the engine adapter does not support provisioning', async () => {
    getById.mockResolvedValue({ id: 'v1', formId: 'f1', engineSchemaRef: null, state: 'draft' });
    createAdapter.mockReturnValue({}); // adapter without upsertSchema
    await expect(svc.provision({ ...actor, schema })).rejects.toThrow(/does not support/i);
    expect(updateDraft).not.toHaveBeenCalled();
  });

  // A stale designer must not write to a version someone else has moved on from.
  it('provision: refuses a version that is no longer the current one', async () => {
    getById.mockResolvedValue({ id: 'v1', formId: 'f1', state: 'draft' });
    getCurrent.mockResolvedValue({ id: 'v2' });
    const upsertSchema = jest.fn();
    createAdapter.mockReturnValue({ upsertSchema });

    await expect(svc.provision({ ...actor, schema })).rejects.toMatchObject({ statusCode: 409 });
    expect(upsertSchema).not.toHaveBeenCalled();
    expect(updateDraft).not.toHaveBeenCalled();
  });

  // The engine call runs after the lock is released, so a second save must not start alongside it.
  it('provision: refuses while another save is still writing the schema', async () => {
    getById.mockResolvedValue({
      id: 'v1',
      formId: 'f1',
      state: 'draft',
      engineSyncStatus: 'provisioning',
      updatedAt: new Date(),
    });
    const upsertSchema = jest.fn();
    createAdapter.mockReturnValue({ upsertSchema });

    await expect(svc.provision({ ...actor, schema })).rejects.toMatchObject({ statusCode: 409 });
    expect(upsertSchema).not.toHaveBeenCalled();
  });

  it('provision: proceeds when an earlier save stopped part way', async () => {
    getById.mockResolvedValue({
      id: 'v1',
      formId: 'f1',
      state: 'draft',
      engineSyncStatus: 'provisioning',
      updatedAt: new Date(Date.now() - 10 * 60 * 1000),
    });
    const upsertSchema = jest.fn().mockResolvedValue({ engineRef: 'eng-1' });
    createAdapter.mockReturnValue({ upsertSchema });

    await svc.provision({ ...actor, schema });
    expect(upsertSchema).toHaveBeenCalled();
  });

  it('provision: refuses a current version that has been published', async () => {
    getById.mockResolvedValue({ id: 'v1', formId: 'f1', state: 'published' });
    const upsertSchema = jest.fn();
    createAdapter.mockReturnValue({ upsertSchema });

    await expect(svc.provision({ ...actor, schema })).rejects.toMatchObject({ statusCode: 409 });
    expect(upsertSchema).not.toHaveBeenCalled();
  });
});
