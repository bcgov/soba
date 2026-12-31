'use client';

import { useCallback, useRef, useState } from 'react';
import { useSWRConfig } from 'swr';
import { v7 as uuidv7 } from 'uuid';
import type { FormType } from '@formio/react';
import { ApiErrorCodes } from '@soba/lib';
import {
  createFormVersion,
  createSobaFormioForm,
  getFormVersionSchema,
  getSobaForm,
  getSobaFormVersion,
  lookupFormVersions,
  publishSobaFormVersion,
  saveFormVersionSchema,
} from '@/src/shared/api/sobaApi';
import {
  deleteSobaFormVersion,
  deleteSobaForm,
  unpublishSobaFormVersion,
  updateSobaForm,
} from '@/src/shared/api/sobaApiDesign';
import { useAuthedSWR } from '@/src/shared/api/useAuthedSWR';
import { ApiError } from '@/src/shared/api/sobaHelpers';
import { sessionReadConfig } from '@/src/shared/api/swrConfig';
import { classifyDataError } from '@/src/shared/api/dataError';
import type { DataError, WriteOutcome } from '@/src/shared/api/dataContracts';
import type {
  CreateFormFields,
  CreateSobaFormioFormResponse,
  FormVersionSummary,
  SobaFormType,
  SobaFormVersionType,
  SobaResponseFormType,
} from '@/src/types/forms';
import { versionsKey } from './useFormVersions';
import { useFormVersionSchema, useSchemaCache } from './useFormVersionSchema';

const EMPTY_VERSIONS: FormVersionSummary[] = [];

/** Publish was refused because the version's last schema save failed or is still running. */
export const isPublishNotReady = (error: unknown) =>
  error instanceof ApiError && error.code === ApiErrorCodes.form_not_ready;

/** A save or publish was refused because the schema was saved since the one it is based on was read. */
export const isSchemaChanged = (error: unknown) =>
  error instanceof ApiError && error.code === ApiErrorCodes.schema_changed;

/** The design read of a form, with the caller's permissions on it. */
export const designFormKey = (formId: string) => ['design-form', formId] as const;

/** The design read of a form; no id waits. */
export function useDesignFormRead(formId?: string) {
  return useAuthedSWR(
    formId ? designFormKey(formId) : null,
    (token) => getSobaForm(token, formId as string),
    sessionReadConfig,
  );
}

/** A form's versions for pickers, capped (see `truncated`); no id waits. */
export function useFormVersionLookup(formId?: string) {
  return useAuthedSWR(
    formId ? [...versionsKey(formId), 'lookup'] : null,
    (token) => lookupFormVersions(token, formId as string),
    sessionReadConfig,
  );
}

/**
 * What the designer is editing: the form, its current version, the selected version's schema, and
 * the unsaved edits layered over them. Edits are held apart from the loaded values so a
 * revalidation can never overwrite what the user has typed.
 */
export function useForm(formId?: string) {
  const { data: form, mutate: refreshForm, error: formError } = useDesignFormRead(formId);

  // A version made here that nobody has saved yet. The form does not count it as current and the
  // options leave it out, so only this page can reach it: leaving drops it.
  const [openedVersion, setOpenedVersion] = useState<FormVersionSummary | null>(null);
  // Once a save lands it is the form's current version, with the number it took.
  if (openedVersion && form?.currentVersion?.id === openedVersion.id) {
    setOpenedVersion(null);
  }

  // Save and publish target this version, so it comes from the form and never from the options.
  const currentVersion: FormVersionSummary | null = openedVersion ?? form?.currentVersion ?? null;

  const { data: versionOptions, error: versionsError } = useFormVersionLookup(formId);
  const versions = Array.isArray(versionOptions?.items) ? versionOptions.items : EMPTY_VERSIONS;

  const [selectedVersionId, setSelectedVersionId] = useState<string>('current');
  // The current version is never shown as history, such as a draft picked over a new version that
  // was then discarded.
  if (selectedVersionId !== 'current' && selectedVersionId === currentVersion?.id) {
    setSelectedVersionId('current');
  }
  const isHistoryView = selectedVersionId !== 'current';

  // Read by id, so the history tab can open a version the options stopped short of.
  const { data: selectedVersion, error: selectedVersionError } = useAuthedSWR(
    isHistoryView ? ['form-version', selectedVersionId] : null,
    (token) => getSobaFormVersion(token, selectedVersionId),
    sessionReadConfig,
  );
  const activeVersion: FormVersionSummary | null = isHistoryView
    ? (selectedVersion ?? null)
    : currentVersion;

  const {
    data: loadedVersionSchema,
    isLoading: schemaLoading,
    error: schemaError,
  } = useFormVersionSchema(activeVersion?.id);

  const { mutate: globalMutate } = useSWRConfig();
  const { store: storeSchema, forget: forgetSchema } = useSchemaCache();

  /**
   * After a version write. The form carries the current version; the key prefix reaches the
   * version options and every page of the history table.
   */
  const refreshVersions = useCallback(async () => {
    if (!formId) return;
    const [prefix] = versionsKey(formId);
    await Promise.all([
      refreshForm(),
      globalMutate((key) => Array.isArray(key) && key[0] === prefix && key[1] === formId),
    ]);
  }, [globalMutate, formId, refreshForm]);

  // schemaError arrives already classified from useFormVersionSchema; the rest are raw.
  const rawError = formError ?? versionsError ?? selectedVersionError ?? null;
  const loadError: DataError | null = rawError ? classifyDataError(rawError) : schemaError;

  const [editedSchema, setEditedSchema] = useState<FormType | null>(null);
  const [editedName, setEditedName] = useState<string | null>(null);
  // The version the unsaved edits were made on, null when the form had none, and its number then.
  // Saving them onto another version would overwrite it, and so would the number of a schema read
  // again under them.
  const [editsBase, setEditsBase] = useState<{
    versionId: string | null;
    revisionNo: number;
  } | null>(null);

  const activeVersionId = activeVersion?.id ?? null;
  // A version with no schema yet has had no save, so it is at 0.
  const loadedRevisionNo = loadedVersionSchema?.currentRevisionNo ?? 0;
  const markEditsBase = useCallback(
    () =>
      setEditsBase((base) => base ?? { versionId: activeVersionId, revisionNo: loadedRevisionNo }),
    [activeVersionId, loadedRevisionNo],
  );
  const setSchema = useCallback(
    (next: FormType | null) => {
      setEditedSchema(next);
      markEditsBase();
    },
    [markEditsBase],
  );
  const setName = useCallback(
    (next: string) => {
      setEditedName(next);
      markEditsBase();
    },
    [markEditsBase],
  );

  const currentVersionId = currentVersion?.id;
  // The version a save was refused for, whose cached schema may be older than the saved one.
  const [refusedSave, setRefusedSave] = useState<{
    versionId: string;
    schemaChanged: boolean;
  } | null>(null);
  // Counts the times the edits were thrown away, each of which the designer must be drawn again for.
  const [designerResets, setDesignerResets] = useState(0);

  /** Once the edits are saved. The designer keeps showing them. */
  const clearEdits = useCallback(() => {
    setEditedSchema(null);
    setEditedName(null);
    setEditsBase(null);
    setRefusedSave(null);
  }, []);

  const isDirty = editedSchema !== null || editedName !== null;
  /** Throws the edits away and shows what is saved. */
  const discardEdits = useCallback(() => {
    clearEdits();
    if (isDirty) setDesignerResets((resets) => resets + 1);
    // Without the edits over it, the older schema would be shown as the saved one.
    if (refusedSave) forgetSchema(refusedSave.versionId);
  }, [clearEdits, isDirty, refusedSave, forgetSchema]);

  /** After a save refused by a conflict. Edits are kept. */
  const markSaveRefused = useCallback(
    (error: unknown) => {
      if (!currentVersionId) return;
      const schemaChanged = isSchemaChanged(error);
      if (isDirty || schemaChanged) setRefusedSave({ versionId: currentVersionId, schemaChanged });
      else forgetSchema(currentVersionId);
    },
    [currentVersionId, isDirty, forgetSchema],
  );

  /** Replaces the edits with the saved draft. They are kept when it cannot be read. */
  const loadSavedDraft = useCallback(
    async (token: string) => {
      if (!refusedSave) return;
      const saved = await getFormVersionSchema(token, refusedSave.versionId);
      // The draft may be published or deleted by now. A deleted one has no schema to show, so the
      // form moves on from it first.
      await refreshVersions();
      await storeSchema(refusedSave.versionId, saved);
      clearEdits();
      setDesignerResets((resets) => resets + 1);
    },
    [refusedSave, refreshVersions, storeSchema, clearEdits],
  );

  const selectVersion = useCallback(
    (versionId: string) => {
      // The history table lists the current version too. Opening it there opens the draft.
      setSelectedVersionId(versionId === currentVersionId ? 'current' : versionId);
      discardEdits();
    },
    [discardEdits, currentVersionId],
  );

  /** Edit a version just made, which stays unlisted until it is saved, as the current one. */
  const openVersion = useCallback(
    (version: FormVersionSummary) => {
      setOpenedVersion(version);
      setSelectedVersionId('current');
      discardEdits();
    },
    [discardEdits],
  );

  /** Drop everything unsaved: the edits, and a new version nobody has saved, which leaving drops. */
  const discardUnsaved = useCallback(() => {
    discardEdits();
    setOpenedVersion(null);
  }, [discardEdits]);

  return {
    form: form ?? null,
    versions,
    versionsTruncated: versionOptions?.truncated === true,
    versionsLimit: versionOptions?.limit,
    currentVersion,
    activeVersion,
    selectedVersionId,
    isHistoryView,
    historicalVersionNo: isHistoryView ? (activeVersion?.versionNo ?? null) : null,
    schema: editedSchema ?? loadedVersionSchema?.schema ?? null,
    editedSchema,
    // What a save is based on.
    schemaRevisionNo: editsBase?.revisionNo ?? loadedRevisionNo,
    // The version the schema came from: the one the edits were made on, else the active version.
    schemaVersionId: (editedSchema === null ? null : editsBase?.versionId) ?? activeVersionId,
    name: editedName ?? form?.name ?? '',
    description: form?.description ?? '',
    isDirty,
    // Unsaved edits made on a version that is no longer the form's current one.
    editsStale:
      !isHistoryView && editsBase !== null && editsBase.versionId !== (currentVersion?.id ?? null),
    // The draft on screen is older than the saved one, so it can be neither saved nor published.
    draftChanged: !!refusedSave?.schemaChanged && refusedSave.versionId === currentVersionId,
    designerResets,
    // The draft is not assembled until the form, and any selected version, have answered. Until
    // then there is no schema key, so schemaLoading alone reports ready.
    // A read that failed has answered: these reads do not revalidate on their own, so reporting
    // loading here would leave the designer on a spinner for the life of the page.
    loading:
      !!formId &&
      !loadError &&
      (form === undefined || (isHistoryView && selectedVersion === undefined) || schemaLoading),
    error: loadError,
    setName,
    setSchema,
    clearEdits,
    discardEdits,
    discardUnsaved,
    markSaveRefused,
    loadSavedDraft,
    selectVersion,
    openVersion,
    openedVersion,
    refreshForm,
    refreshVersions,
  };
}

/**
 * Runs a create under ids minted for it. The key names the create, not its fields, so a retry sends
 * the same ids even after an edit and gets back what the first attempt made. A success or a refusal
 * releases them; after a network error or a 5xx the server may have committed, so they are kept.
 */
function usePendingIds<T>(mint: () => T) {
  const pending = useRef<{ key: string; ids: T } | null>(null);
  return useCallback(
    async <R>(key: string, request: (ids: T) => Promise<R>): Promise<R> => {
      if (pending.current?.key !== key) pending.current = { key, ids: mint() };
      try {
        const value = await request(pending.current.ids);
        pending.current = null;
        return value;
      } catch (err) {
        if (err instanceof ApiError && err.status < 500) pending.current = null;
        throw err;
      }
    },
    [mint],
  );
}

const mintVersionId = () => uuidv7();
const mintFormIds = () => ({ id: uuidv7(), versionId: uuidv7() });

/**
 * The write side of one form: its record, its version schemas, and new versions. Each action
 * updates the caches it affects, so a component never refreshes by hand.
 */
export function useFormWriter(formId: string) {
  const { mutate } = useSWRConfig();
  const { store: storeSchema, forget: forgetSchema } = useSchemaCache();

  const refreshForm = useCallback(() => mutate(designFormKey(formId)), [mutate, formId]);
  // The form carries the current version, so a new version changes it too: refresh both.
  const refreshVersions = useCallback(() => {
    const [prefix] = versionsKey(formId);
    return Promise.all([
      refreshForm(),
      mutate((key) => Array.isArray(key) && key[0] === prefix && key[1] === formId),
    ]);
  }, [mutate, formId, refreshForm]);
  // The schema just written, seeded into the cache so the next read does not drop back to the
  // pre-save body (these reads do not revalidate on their own). `version` is the write's response,
  // so the number is the one that write left.
  const commitSchema = useCallback(
    (version: SobaFormVersionType, schema: FormType) =>
      storeSchema(version.id, { schema, currentRevisionNo: version.currentRevisionNo }),
    [storeSchema],
  );

  const update = useCallback(
    async (
      token: string,
      patch: Partial<SobaFormType>,
    ): Promise<WriteOutcome<SobaResponseFormType>> => {
      const value = await updateSobaForm(token, formId, patch);
      await Promise.all([refreshForm(), mutate((key) => Array.isArray(key) && key[0] === 'forms')]);
      return { status: 'applied', value };
    },
    [mutate, formId, refreshForm],
  );

  const withNewVersionId = usePendingIds(mintVersionId);
  const withRestoreId = usePendingIds(mintVersionId);

  // With no schema, the server starts the draft from the source version's, else the default form. A
  // retry then keeps its id only while the source is at the same number, or it could get back a copy
  // of an older schema.
  const createVersion = useCallback(
    async (
      token: string,
      sourceSchema: FormType | null,
      fromVersionId?: string,
      fromRevisionNo?: number,
    ): Promise<WriteOutcome<SobaFormVersionType>> => {
      const schema = sourceSchema ?? undefined;
      const { value: made, created } = await withNewVersionId(
        `${formId}:${fromVersionId}:${schema ? 'edited' : fromRevisionNo}`,
        (id) => createFormVersion(token, { id, formId, fromFormVersionId: fromVersionId, schema }),
      );
      // A retry got back the draft an earlier attempt made, maybe from an older schema: save this one.
      const value =
        schema && !created
          ? await saveFormVersionSchema(token, made.id, schema, made.currentRevisionNo)
          : made;
      if (schema) await commitSchema(value, schema);
      await refreshVersions();
      return { status: 'applied', value };
    },
    [formId, withNewVersionId, commitSchema, refreshVersions],
  );

  // The server starts the draft from the source version's schema.
  const restoreVersion = useCallback(
    async (token: string, fromVersionId: string): Promise<WriteOutcome<SobaFormVersionType>> => {
      const { value } = await withRestoreId(`${formId}:${fromVersionId}`, (id) =>
        createFormVersion(token, { id, formId, fromFormVersionId: fromVersionId }),
      );
      await refreshVersions();
      return { status: 'applied', value };
    },
    [formId, withRestoreId, refreshVersions],
  );

  const saveSchema = useCallback(
    async (
      token: string,
      versionId: string,
      schema: FormType,
      baseRevisionNo: number,
    ): Promise<WriteOutcome<void>> => {
      const saved = await saveFormVersionSchema(token, versionId, schema, baseRevisionNo);
      await commitSchema(saved, schema);
      // A save makes an opened version a draft, which the form then counts as current.
      await refreshVersions();
      return { status: 'applied', value: undefined };
    },
    [commitSchema, refreshVersions],
  );

  /**
   * Publishes the schema saved on the server; none is sent. When the caller's copy turns out to be
   * older, it is read again, whether the publish was refused or someone else had published already.
   */
  const publishVersion = useCallback(
    async (
      token: string,
      versionId: string,
      baseRevisionNo: number,
    ): Promise<WriteOutcome<void>> => {
      try {
        const published = await publishSobaFormVersion(token, versionId, baseRevisionNo);
        if (published.currentRevisionNo !== baseRevisionNo) forgetSchema(versionId);
      } catch (e: unknown) {
        if (isSchemaChanged(e)) forgetSchema(versionId);
        throw e;
      }
      await refreshVersions();
      return { status: 'applied', value: undefined };
    },
    [forgetSchema, refreshVersions],
  );

  const unpublishVersion = useCallback(
    async (token: string, versionId: string): Promise<WriteOutcome<void>> => {
      await unpublishSobaFormVersion(token, versionId);
      await refreshVersions();
      return { status: 'applied', value: undefined };
    },
    [refreshVersions],
  );

  // Only a draft can be deleted; the server refuses any other state.
  const deleteVersion = useCallback(
    async (token: string, versionId: string): Promise<WriteOutcome<void>> => {
      await deleteSobaFormVersion(token, versionId);
      await refreshVersions();
      return { status: 'applied', value: undefined };
    },
    [refreshVersions],
  );

  const remove = useCallback(
    async (token: string): Promise<WriteOutcome<void>> => {
      await deleteSobaForm(token, formId);
      // Clear the detail and all cached list pages, then re-read mounted lists.
      await Promise.all([
        mutate(designFormKey(formId), undefined, { revalidate: false }),
        mutate((key) => Array.isArray(key) && key[0] === 'forms', undefined, { revalidate: true }),
      ]);
      return { status: 'applied', value: undefined };
    },
    [formId, mutate],
  );

  return {
    update,
    createVersion,
    restoreVersion,
    saveSchema,
    publishVersion,
    unpublishVersion,
    deleteVersion,
    remove,
  };
}

/**
 * Create a new form with its first version, ready to open in the designer. One form per mounted
 * creator and workspace: a retry gets back the form an earlier attempt made, under its first name.
 */
export function useFormCreator() {
  const withFormIds = usePendingIds(mintFormIds);
  const create = useCallback(
    async (
      token: string,
      data: CreateFormFields,
      workspaceId?: string,
    ): Promise<WriteOutcome<CreateSobaFormioFormResponse>> => {
      // No schema: the server gives the first version the default form.
      const { value } = await withFormIds(workspaceId ?? '', (ids) =>
        createSobaFormioForm(token, { ...data, ...ids }, workspaceId),
      );
      return { status: 'applied', value };
    },
    [withFormIds],
  );
  return { create };
}
