import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import useSWR, { SWRConfig, unstable_serialize, useSWRConfig, type Cache } from 'swr';

const getSobaForm = vi.fn();
const lookupFormVersions = vi.fn();
const getSobaFormVersion = vi.fn();
const getFormVersionSchema = vi.fn();
const createFormVersion = vi.fn();
const saveFormVersionSchema = vi.fn();
const publishSobaFormVersion = vi.fn();
vi.mock('@/src/shared/api/sobaApi', () => ({
  publishSobaFormVersion: (...args: unknown[]) => publishSobaFormVersion(...args),
  getSobaForm: (...args: unknown[]) => getSobaForm(...args),
  lookupFormVersions: (...args: unknown[]) => lookupFormVersions(...args),
  getSobaFormVersion: (...args: unknown[]) => getSobaFormVersion(...args),
  getFormVersionSchema: (...args: unknown[]) => getFormVersionSchema(...args),
  createFormVersion: (...args: unknown[]) => createFormVersion(...args),
  saveFormVersionSchema: (...args: unknown[]) => saveFormVersionSchema(...args),
}));

const deleteSobaFormVersion = vi.fn();
const unpublishSobaFormVersion = vi.fn();
vi.mock('@/src/shared/api/sobaApiDesign', async (importActual) => ({
  ...(await importActual<Record<string, unknown>>()),
  unpublishSobaFormVersion: (...args: unknown[]) => unpublishSobaFormVersion(...args),
  deleteSobaFormVersion: (...args: unknown[]) => deleteSobaFormVersion(...args),
}));

import makeStore from '@/lib/store';
import { setAuthenticated, setToken } from '@/lib/slices/keycloakSlice';
import { useDesignFormRead, useForm, useFormWriter } from '@/src/features/designer/data/useForm';
import { formVersionSchemaKey } from '@/src/features/designer/data/useFormVersionSchema';
import * as designApi from '@/src/shared/api/sobaApiDesign';
import { ApiError } from '@/src/shared/api/sobaHelpers';

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const V1 = { id: 'v1', versionNo: 1, state: 'published' };
const V2 = { id: 'v2', versionNo: 2, state: 'draft' };
const V3 = { id: 'v3', versionNo: 3, state: 'draft' };
const deleteForm = vi.spyOn(designApi, 'deleteSobaForm');

const cachedSchema = (cache: Cache, versionId: string): unknown =>
  cache.get(unstable_serialize(formVersionSchemaKey(versionId)))?.data;

let store: ReturnType<typeof makeStore>;

function wrapper({ children }: { children: React.ReactNode }) {
  return (
    <Provider store={store}>
      <SWRConfig
        value={{ provider: () => new Map(), dedupingInterval: 0, shouldRetryOnError: false }}
      >
        {children}
      </SWRConfig>
    </Provider>
  );
}

describe('useForm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    deleteForm.mockReset().mockResolvedValue(undefined);
    store = makeStore();
    store.dispatch(setToken('token'));
    store.dispatch(setAuthenticated(true));
    getSobaForm.mockResolvedValue({ id: 'f1', name: 'Form', description: '', currentVersion: V2 });
    lookupFormVersions.mockResolvedValue({ items: [V2, V1], limit: 500, truncated: false });
    getSobaFormVersion.mockImplementation((_token: string, id: string) =>
      Promise.resolve([V1, V2].find((v) => v.id === id)),
    );
    getFormVersionSchema.mockResolvedValue({ schema: { components: [] }, currentRevisionNo: 4 });
  });

  it('clears a deleted form and refreshes lists without requesting its detail again', async () => {
    const list = vi.fn().mockResolvedValue(['f1']);
    const { result } = renderHook(
      () => ({
        form: useDesignFormRead('f1'),
        list: useSWR(['forms', 'ws1'], list),
        writer: useFormWriter('f1'),
      }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.form.data?.id).toBe('f1'));
    await waitFor(() => expect(result.current.list.data).toEqual(['f1']));
    list.mockResolvedValue([]);

    await act(async () => {
      await result.current.writer.remove('token');
    });

    expect(deleteForm).toHaveBeenCalledWith('token', 'f1');
    expect(result.current.form.data).toBeUndefined();
    expect(result.current.list.data).toEqual([]);
    expect(getSobaForm).toHaveBeenCalledTimes(1);
  });

  it('clears cached form list pages that are not mounted', async () => {
    const key = ['forms', 'other-workspace', 'page-2'];
    const list = vi.fn().mockResolvedValue({ items: [{ id: 'f1' }] });
    const { result, rerender } = renderHook(
      ({ active }) => ({
        list: useSWR(active ? key : null, list),
        writer: useFormWriter('f1'),
        swr: useSWRConfig(),
      }),
      { wrapper, initialProps: { active: true } },
    );
    await waitFor(() => expect(result.current.list.data).toEqual({ items: [{ id: 'f1' }] }));
    rerender({ active: false });
    expect(result.current.swr.cache.get(unstable_serialize(key))?.data).toEqual({
      items: [{ id: 'f1' }],
    });

    await act(async () => {
      await result.current.writer.remove('token');
    });

    expect(result.current.swr.cache.get(unstable_serialize(key))?.data).toBeUndefined();
  });

  it('keeps the cached form when deletion is refused', async () => {
    deleteForm.mockRejectedValue(new ApiError('Forbidden', 403));
    const { result } = renderHook(
      () => ({
        form: useDesignFormRead('f1'),
        writer: useFormWriter('f1'),
      }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.form.data?.id).toBe('f1'));

    await act(async () => {
      await expect(result.current.writer.remove('token')).rejects.toThrow('Forbidden');
    });

    expect(result.current.form.data?.id).toBe('f1');
    expect(getSobaForm).toHaveBeenCalledTimes(1);
  });

  // "Design" on the current version's history row would otherwise open the draft read-only.
  it('opens the current version as the editable draft when it is selected by id', async () => {
    const { result } = renderHook(() => useForm('f1'), { wrapper });
    await waitFor(() => expect(result.current.currentVersion?.id).toBe('v2'));

    act(() => result.current.selectVersion('v2'));

    expect(result.current.selectedVersionId).toBe('current');
    expect(result.current.isHistoryView).toBe(false);
    expect(getSobaFormVersion).not.toHaveBeenCalled();
  });

  // Edits made on v2 must not be saved onto a v3 someone else created.
  it('reports unsaved edits as stale once the current version moves on', async () => {
    const { result } = renderHook(() => useForm('f1'), { wrapper });
    await waitFor(() => expect(result.current.currentVersion?.id).toBe('v2'));

    act(() => result.current.setName('Renamed'));
    expect(result.current.editsStale).toBe(false);

    getSobaForm.mockResolvedValue({ id: 'f1', name: 'Form', description: '', currentVersion: V3 });
    await act(async () => {
      await result.current.refreshForm();
    });

    await waitFor(() => expect(result.current.currentVersion?.id).toBe('v3'));
    expect(result.current.editsStale).toBe(true);

    act(() => result.current.discardEdits());
    expect(result.current.editsStale).toBe(false);
  });

  // A new version takes the templates of the version its schema came from.
  it('names the version the unsaved schema edits were made on as their source', async () => {
    const { result } = renderHook(() => useForm('f1'), { wrapper });
    await waitFor(() => expect(result.current.currentVersion?.id).toBe('v2'));
    expect(result.current.schemaVersionId).toBe('v2');

    act(() => result.current.setSchema({ components: [{ key: 'edited' }] } as never));
    getSobaForm.mockResolvedValue({ id: 'f1', name: 'Form', description: '', currentVersion: V3 });
    await act(async () => {
      await result.current.refreshForm();
    });

    await waitFor(() => expect(result.current.currentVersion?.id).toBe('v3'));
    expect(result.current.schemaVersionId).toBe('v2');

    act(() => result.current.discardEdits());
    expect(result.current.schemaVersionId).toBe('v3');
  });

  // The server starts the draft from the source version's schema, so the browser never reads it.
  it('restores a version as a new draft from that version, in one request', async () => {
    createFormVersion.mockResolvedValue({ value: V3, created: true });
    const { result } = renderHook(() => useFormWriter('f1'), { wrapper });

    await act(async () => {
      await result.current.restoreVersion('token', 'v1');
    });

    expect(createFormVersion).toHaveBeenCalledWith('token', {
      id: expect.stringMatching(UUID_V7),
      formId: 'f1',
      fromFormVersionId: 'v1',
    });
    expect(getFormVersionSchema).not.toHaveBeenCalled();
    expect(saveFormVersionSchema).not.toHaveBeenCalled();
  });

  // A retry with the same id returns the draft the first attempt made, rather than a second one, even
  // when the schema was edited in between.
  it('sends the same id when a failed new version is tried again after an edit, and a new id after one lands', async () => {
    createFormVersion
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue({ value: V3, created: true });
    const { result } = renderHook(() => useFormWriter('f1'), { wrapper });
    const schema = { components: [] } as never;
    const edited = { components: [{ key: 'edited' }] } as never;

    await act(async () => {
      await expect(result.current.createVersion('token', schema, 'v2')).rejects.toThrow();
    });
    await act(async () => {
      await result.current.createVersion('token', edited, 'v2');
    });
    await act(async () => {
      await result.current.createVersion('token', schema, 'v2');
    });

    const [failed, retried, next] = createFormVersion.mock.calls.map((call) => call[1].id);
    expect(failed).toMatch(UUID_V7);
    expect(retried).toBe(failed);
    expect(next).not.toBe(failed);
    expect(saveFormVersionSchema).not.toHaveBeenCalled();
  });

  // Without a schema the server copies the source, so a draft from a lost attempt is only the same
  // when that attempt sent none either and the source has not been saved since.
  it('reuses an id without a schema only while the source is at the same number', async () => {
    createFormVersion.mockRejectedValue(new Error('network'));
    const { result } = renderHook(() => useFormWriter('f1'), { wrapper });
    const edited = { components: [{ key: 'edited' }] } as never;
    const attempt = (schema: never | null, revisionNo: number) =>
      act(async () => {
        await expect(
          result.current.createVersion('token', schema, 'v2', revisionNo),
        ).rejects.toThrow('network');
      });

    await attempt(edited, 1);
    await attempt(null, 1);
    await attempt(null, 1);
    await attempt(null, 2);

    const [withEdits, without, same, saved] = createFormVersion.mock.calls.map((c) => c[1].id);
    expect(without).not.toBe(withEdits);
    expect(same).toBe(without);
    expect(saved).not.toBe(without);
  });

  // The first attempt committed but its response was lost, so the draft it returns may hold the
  // schema from before the edit.
  it('saves the schema sent on a retry that got back an earlier draft', async () => {
    createFormVersion.mockResolvedValue({
      value: { ...V3, currentRevisionNo: 0 },
      created: false,
    });
    const saved = { ...V3, currentRevisionNo: 1 };
    saveFormVersionSchema.mockResolvedValue(saved);
    const { result } = renderHook(
      () => ({ writer: useFormWriter('f1'), cache: useSWRConfig().cache }),
      { wrapper },
    );
    const edited = { components: [{ key: 'edited' }] } as never;

    const outcome = await act(() => result.current.writer.createVersion('token', edited, 'v2'));

    expect(saveFormVersionSchema).toHaveBeenCalledWith('token', 'v3', edited, 0);
    // The save raised the number the create answered with.
    expect(outcome).toEqual({ status: 'applied', value: saved });
    expect(cachedSchema(result.current.cache, 'v3')).toEqual({
      schema: edited,
      currentRevisionNo: 1,
    });
  });

  it('caches a new version with the number it was created with', async () => {
    createFormVersion.mockResolvedValue({ value: { ...V3, currentRevisionNo: 0 }, created: true });
    const { result } = renderHook(
      () => ({ writer: useFormWriter('f1'), cache: useSWRConfig().cache }),
      { wrapper },
    );
    const schema = { components: [] } as never;

    await act(async () => {
      await result.current.writer.createVersion('token', schema, 'v2');
    });

    expect(cachedSchema(result.current.cache, 'v3')).toEqual({ schema, currentRevisionNo: 0 });
  });

  it('caches a saved schema with the number the save answered with', async () => {
    saveFormVersionSchema.mockResolvedValue({ ...V2, currentRevisionNo: 5 });
    const { result } = renderHook(
      () => ({ form: useForm('f1'), writer: useFormWriter('f1'), cache: useSWRConfig().cache }),
      { wrapper },
    );
    await waitFor(() =>
      expect(cachedSchema(result.current.cache, 'v2')).toEqual({
        schema: { components: [] },
        currentRevisionNo: 4,
      }),
    );
    const edited = { components: [{ key: 'edited' }] } as never;

    await act(async () => {
      await result.current.writer.saveSchema('token', 'v2', edited, 4);
    });
    expect(saveFormVersionSchema).toHaveBeenCalledWith('token', 'v2', edited, 4);

    expect(cachedSchema(result.current.cache, 'v2')).toEqual({
      schema: edited,
      currentRevisionNo: 5,
    });
    expect(result.current.form.schema).toEqual(edited);
  });

  // A refusal answers the request, so trying again is a new create under a new id.
  it('mints a new id after a new version is refused', async () => {
    createFormVersion
      .mockRejectedValueOnce(new ApiError('Form version id already in use', 409))
      .mockResolvedValue({ value: V3, created: true });
    const { result } = renderHook(() => useFormWriter('f1'), { wrapper });
    const schema = { components: [] } as never;

    await act(async () => {
      await expect(result.current.createVersion('token', schema, 'v2')).rejects.toThrow();
    });
    await act(async () => {
      await result.current.createVersion('token', schema, 'v2');
    });

    const [refused, next] = createFormVersion.mock.calls.map((call) => call[1].id);
    expect(next).not.toBe(refused);
  });

  // The form names its current version, so deleting the newest draft changes it too.
  it('deletes a version, then reads the form and its versions again', async () => {
    deleteSobaFormVersion.mockResolvedValue(undefined);
    const { result } = renderHook(() => ({ form: useForm('f1'), writer: useFormWriter('f1') }), {
      wrapper,
    });
    await waitFor(() => expect(result.current.form.currentVersion?.id).toBe('v2'));
    getSobaForm.mockClear();
    lookupFormVersions.mockClear();

    await act(async () => {
      await result.current.writer.deleteVersion('token', 'v2');
    });

    expect(deleteSobaFormVersion).toHaveBeenCalledWith('token', 'v2');
    expect(getSobaForm).toHaveBeenCalled();
    expect(lookupFormVersions).toHaveBeenCalled();
  });

  it('unpublishes a version, then reads the form and its versions again', async () => {
    unpublishSobaFormVersion.mockResolvedValue({ ...V1, state: 'archived' });
    const { result } = renderHook(() => ({ form: useForm('f1'), writer: useFormWriter('f1') }), {
      wrapper,
    });
    await waitFor(() => expect(result.current.form.currentVersion?.id).toBe('v2'));
    getSobaForm.mockClear();
    lookupFormVersions.mockClear();

    await act(async () => {
      await result.current.writer.unpublishVersion('token', 'v1');
    });

    expect(unpublishSobaFormVersion).toHaveBeenCalledWith('token', 'v1');
    expect(getSobaForm).toHaveBeenCalled();
    expect(lookupFormVersions).toHaveBeenCalled();
  });

  it('publishes a version at the revision it is given, then reads the form and its versions again', async () => {
    publishSobaFormVersion.mockResolvedValue({ ...V1, currentRevisionNo: 7 });
    const { result } = renderHook(() => ({ form: useForm('f1'), writer: useFormWriter('f1') }), {
      wrapper,
    });
    await waitFor(() => expect(result.current.form.currentVersion?.id).toBe('v2'));
    getSobaForm.mockClear();
    lookupFormVersions.mockClear();

    await act(async () => {
      await result.current.writer.publishVersion('token', 'v1', 7);
    });

    expect(publishSobaFormVersion).toHaveBeenCalledWith('token', 'v1', 7);
    expect(getSobaForm).toHaveBeenCalled();
    expect(lookupFormVersions).toHaveBeenCalled();
  });

  it('does not read again when unpublishing is refused', async () => {
    unpublishSobaFormVersion.mockRejectedValue(new ApiError('Request failed (409)', 409));
    const { result } = renderHook(() => ({ form: useForm('f1'), writer: useFormWriter('f1') }), {
      wrapper,
    });
    await waitFor(() => expect(result.current.form.currentVersion?.id).toBe('v2'));
    getSobaForm.mockClear();

    await act(async () => {
      await expect(result.current.writer.unpublishVersion('token', 'v1')).rejects.toThrow();
    });

    expect(getSobaForm).not.toHaveBeenCalled();
  });

  it('opens an older version as history, read by id', async () => {
    const { result } = renderHook(() => useForm('f1'), { wrapper });
    await waitFor(() => expect(result.current.currentVersion?.id).toBe('v2'));

    act(() => result.current.selectVersion('v1'));

    expect(result.current.isHistoryView).toBe(true);
    await waitFor(() => expect(result.current.activeVersion?.id).toBe('v1'));
    expect(getSobaFormVersion).toHaveBeenCalledWith('token', 'v1');
  });
});
