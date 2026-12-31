import { FormVersionService } from '../../../src/core/services/formVersionService';
import * as repo from '../../../src/core/db/repos/formVersionRepo';

jest.mock('../../../src/core/db/client', () => ({
  db: { transaction: (cb: (tx: unknown) => unknown) => cb({}) },
}));

jest.mock('../../../src/core/db/repos/formVersionRepo', () => ({
  getFormVersionById: jest.fn(),
  getPublishedVersionForForm: jest.fn(),
  lockFormVersion: jest.fn(),
  getCurrentFormVersion: jest.fn(),
  updateFormVersionDraft: jest.fn(),
  nextFormVersionNo: jest.fn(),
}));

const getById = repo.getFormVersionById as unknown as jest.Mock;
const getPublished = repo.getPublishedVersionForForm as unknown as jest.Mock;
const updateDraft = repo.updateFormVersionDraft as unknown as jest.Mock;
const lock = repo.lockFormVersion as unknown as jest.Mock;
const getCurrent = repo.getCurrentFormVersion as unknown as jest.Mock;
const nextNo = repo.nextFormVersionNo as unknown as jest.Mock;

const actor = {
  workspaceId: 'ws1',
  actorId: 'actor-1',
  actorDisplayLabel: 'Author',
  formVersionId: 'v1',
};
const publishing = { ...actor, baseRevisionNo: 4 };

const svc = new FormVersionService();

describe('FormVersionService state transitions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    updateDraft.mockResolvedValue({ id: 'v1' });
    // The locked row is the row the service read; v1 is the form's current version.
    lock.mockImplementation((workspaceId: string, id: string) => getById(workspaceId, id));
    getCurrent.mockResolvedValue({ id: 'v1' });
  });

  it('publish: draft → published, sets publishedAt/By and demotes the incumbent', async () => {
    getById.mockResolvedValue({
      id: 'v1',
      formId: 'f1',
      state: 'draft',
      engineSyncStatus: 'ready',
      currentRevisionNo: 4,
    });
    getPublished.mockResolvedValue({ id: 'old', formId: 'f1', state: 'published' });

    await svc.publish(publishing);

    expect(updateDraft).toHaveBeenCalledWith(
      'ws1',
      'old',
      'Author',
      expect.objectContaining({ state: 'archived', publishedAt: null, publishedBy: null }),
      expect.anything(),
    );
    expect(updateDraft).toHaveBeenCalledWith(
      'ws1',
      'v1',
      'Author',
      expect.objectContaining({
        state: 'published',
        publishedBy: 'actor-1',
        publishedAt: expect.any(Date),
        deletedAt: null,
        deletedBy: null,
      }),
      expect.anything(),
    );
  });

  // Its schema was written when it was created, so it does not need a save first.
  it('publish: opened → published, under the next free number', async () => {
    getById.mockResolvedValue({
      id: 'v1',
      workspaceId: 'ws1',
      formId: 'f1',
      state: 'opened',
      engineSyncStatus: 'ready',
      currentRevisionNo: 4,
    });
    getCurrent.mockResolvedValue(null);
    getPublished.mockResolvedValue(null);
    nextNo.mockResolvedValue(1);

    await svc.publish(publishing);

    expect(updateDraft).toHaveBeenCalledWith(
      'ws1',
      'v1',
      'Author',
      expect.objectContaining({ state: 'published', versionNo: 1 }),
      expect.anything(),
    );
  });

  it('unpublish: rejects an opened version', async () => {
    getById.mockResolvedValue({ id: 'v1', formId: 'f1', state: 'opened' });

    await expect(svc.unpublish(actor)).rejects.toThrow(/Cannot change/);
    expect(updateDraft).not.toHaveBeenCalled();
  });

  it('publish: rejects when engineSyncStatus is not ready', async () => {
    getById.mockResolvedValue({
      id: 'v1',
      formId: 'f1',
      state: 'draft',
      engineSyncStatus: 'pending',
      currentRevisionNo: 4,
    });
    await expect(svc.publish(publishing)).rejects.toMatchObject({
      statusCode: 400,
      code: 'form_not_ready',
    });
    expect(updateDraft).not.toHaveBeenCalled();
  });

  // The person publishing approves the schema they have read, not one saved since. Only the locked
  // row tells: a save can finish after any earlier read.
  it.each([3, 5])('publish: refuses a base of %s when the version is at 4', async (base) => {
    const row = { id: 'v1', formId: 'f1', state: 'draft', engineSyncStatus: 'ready' };
    getById.mockResolvedValue({ ...row, currentRevisionNo: base });
    lock.mockResolvedValue({ ...row, currentRevisionNo: 4 });

    await expect(svc.publish({ ...actor, baseRevisionNo: base })).rejects.toMatchObject({
      statusCode: 409,
      code: 'schema_changed',
    });
    expect(getPublished).not.toHaveBeenCalled();
    expect(updateDraft).not.toHaveBeenCalled();
  });

  // A publish that is tried again has succeeded already, whatever it was based on.
  it.each([3, 4])('publish: returns a published version to a base of %s', async (base) => {
    const row = {
      id: 'v1',
      formId: 'f1',
      state: 'published',
      engineSyncStatus: 'ready',
      currentRevisionNo: 4,
    };
    getById.mockResolvedValue(row);

    await expect(svc.publish({ ...actor, baseRevisionNo: base })).resolves.toBe(row);
    expect(updateDraft).not.toHaveBeenCalled();
  });

  it('unpublish: published → archived, clears publishedAt/By', async () => {
    getById.mockResolvedValue({
      id: 'v1',
      formId: 'f1',
      state: 'published',
      engineSyncStatus: 'ready',
      currentRevisionNo: 4,
    });
    await svc.unpublish(actor);
    expect(updateDraft).toHaveBeenCalledWith(
      'ws1',
      'v1',
      'Author',
      expect.objectContaining({ state: 'archived', publishedAt: null, publishedBy: null }),
      expect.anything(),
    );
  });

  it('unpublish: rejects a non-published version', async () => {
    getById.mockResolvedValue({
      id: 'v1',
      formId: 'f1',
      state: 'draft',
      engineSyncStatus: 'ready',
      currentRevisionNo: 4,
    });
    await expect(svc.unpublish(actor)).rejects.toThrow(/Cannot change/i);
    expect(updateDraft).not.toHaveBeenCalled();
  });

  it('delete: draft → deleted, sets deletedAt/By and clears publishedAt/By', async () => {
    lock.mockResolvedValue({ id: 'v1', formId: 'f1', state: 'draft' });
    await svc.delete(actor);
    expect(lock).toHaveBeenCalledWith('ws1', 'v1', expect.anything());
    // The state check and the write share the locking transaction.
    expect(updateDraft.mock.calls[0][4]).toBe(lock.mock.calls[0][2]);
    expect(updateDraft).toHaveBeenCalledWith(
      'ws1',
      'v1',
      'Author',
      expect.objectContaining({
        state: 'deleted',
        deletedAt: expect.any(Date),
        deletedBy: 'Author',
        publishedAt: null,
        publishedBy: null,
      }),
      expect.anything(),
    );
  });

  // A version that has been live, or one never saved, stays in the form's history.
  it.each(['opened', 'published', 'archived'])(
    'delete: refuses a version that is %s',
    async (state) => {
      lock.mockResolvedValue({ id: 'v1', formId: 'f1', state });
      await expect(svc.delete(actor)).rejects.toMatchObject({
        statusCode: 400,
        message: 'Only draft versions can be deleted',
      });
      expect(updateDraft).not.toHaveBeenCalled();
    },
  );

  // Lookups skip deleted rows; the transition table refuses them even when one is read.
  it.each([
    ['publish', () => svc.publish(publishing)],
    ['unpublish', () => svc.unpublish(actor)],
  ])('%s: a deleted version stays deleted', async (_label, action) => {
    getById.mockResolvedValue({
      id: 'v1',
      formId: 'f1',
      state: 'deleted',
      engineSyncStatus: 'ready',
      currentRevisionNo: 4,
    });
    await expect(action()).rejects.toThrow(/Cannot change form version state from 'deleted'/);
    expect(updateDraft).not.toHaveBeenCalled();
  });

  it('publish: throws NotFoundError when the version is missing', async () => {
    getById.mockResolvedValue(null);
    await expect(svc.publish(publishing)).rejects.toThrow(/not found/i);
    expect(updateDraft).not.toHaveBeenCalled();
  });

  it('unpublish: throws NotFoundError when the version is missing', async () => {
    getById.mockResolvedValue(null);
    await expect(svc.unpublish(actor)).rejects.toThrow(/not found/i);
    expect(updateDraft).not.toHaveBeenCalled();
  });

  // The lock skips deleted rows, so an already deleted version is not found.
  it('delete: throws NotFoundError when the version is missing or deleted', async () => {
    lock.mockResolvedValue(null);
    await expect(svc.delete(actor)).rejects.toThrow(/not found/i);
    expect(updateDraft).not.toHaveBeenCalled();
  });

  // A stale designer publishing an older draft would archive the version that is live.
  it('publish: refuses a draft that is no longer the current version', async () => {
    getById.mockResolvedValue({
      id: 'v1',
      formId: 'f1',
      state: 'draft',
      engineSyncStatus: 'ready',
      currentRevisionNo: 4,
    });
    getCurrent.mockResolvedValue({ id: 'v2' });

    await expect(svc.publish(publishing)).rejects.toMatchObject({ statusCode: 409 });
    expect(getPublished).not.toHaveBeenCalled();
    expect(updateDraft).not.toHaveBeenCalled();
  });

  // An owner may put an older version back live.
  it('publish: publishes an archived version that is not the current one and demotes the incumbent', async () => {
    getById.mockResolvedValue({
      id: 'v1',
      formId: 'f1',
      state: 'archived',
      engineSyncStatus: 'ready',
      currentRevisionNo: 4,
    });
    getCurrent.mockResolvedValue({ id: 'v2' });
    getPublished.mockResolvedValue({ id: 'v2', formId: 'f1', state: 'published' });

    await svc.publish(publishing);

    expect(getCurrent).not.toHaveBeenCalled();
    expect(updateDraft).toHaveBeenCalledWith(
      'ws1',
      'v2',
      'Author',
      expect.objectContaining({ state: 'archived' }),
      expect.anything(),
    );
    expect(updateDraft).toHaveBeenCalledWith(
      'ws1',
      'v1',
      'Author',
      expect.objectContaining({ state: 'published', publishedBy: 'actor-1' }),
      expect.anything(),
    );
  });

  it('unpublish: returns an archived version unchanged without updating it', async () => {
    const row = { id: 'v1', formId: 'f1', state: 'archived' };
    getById.mockResolvedValue(row);

    await expect(svc.unpublish(actor)).resolves.toBe(row);
    expect(updateDraft).not.toHaveBeenCalled();
  });

  it('unpublish: locks the version and writes in the locking transaction', async () => {
    getById.mockResolvedValue({ id: 'v1', formId: 'f1', state: 'published' });

    await svc.unpublish(actor);

    expect(lock).toHaveBeenCalledWith('ws1', 'v1', expect.anything());
    expect(updateDraft.mock.calls[0][4]).toBe(lock.mock.calls[0][2]);
  });

  // Another version of the form published between this one's read and its write.
  it.each([
    [
      'answers a clash on the one-published-version index with a conflict',
      'form_version_one_published_uq',
      409,
    ],
    [
      'passes any other unique violation through',
      'form_version_workspace_form_version_uq',
      undefined,
    ],
  ])('publish: %s', async (_label, constraint, statusCode) => {
    getById.mockResolvedValue({
      id: 'v1',
      formId: 'f1',
      state: 'draft',
      engineSyncStatus: 'ready',
      currentRevisionNo: 4,
    });
    getPublished.mockResolvedValue(null);
    const violation = Object.assign(new Error('duplicate key'), {
      code: '23505',
      severity: 'ERROR',
      constraint,
    });
    updateDraft.mockRejectedValue(violation);

    const outcome = svc.publish(publishing);

    if (statusCode) await expect(outcome).rejects.toMatchObject({ statusCode });
    else await expect(outcome).rejects.toBe(violation);
  });
});
