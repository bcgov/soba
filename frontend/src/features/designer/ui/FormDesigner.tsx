'use client';

import React, { useMemo, useRef, useCallback, useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import dynamic from 'next/dynamic';
import { ensureBcgovFormioRegistered } from '@/src/features/formio-v5/registerBcgovFormio';

import { useFormioV5FormChrome } from '@/lib/hooks/useFormioV5FormChrome';

import { useDictionary } from '@/app/[lang]/Providers';
import { useKeycloak } from '@/lib/hooks/useKeycloak';
import type { FormType, FormBuilderProps } from '@formio/react';
import './FormDesigner.module.css';
import { CenteredProgress } from '@/app/ui/base/CenteredProgress';
import { useNotificationStore } from '@/lib/hooks/useNotificationStore';
import { newFormSchema, normalizeSchema } from '@soba/lib';
import { buildExportFilename } from '@/src/features/designer/exportFilename';

import { useSchemaHistory } from '@/src/features/designer/useSchemaHistory';

// Import Types
import type { FormBuilder as FormioBuilderInstance } from '@formio/js';
import { isSessionExpired } from '@/src/shared/api/dataError';

/** The WebformBuilder inside the wrapper; its `form` is the live schema, unlike `builder.form`. */
const webformBuilder = (builder: FormioBuilderInstance | null) =>
  (
    builder as unknown as {
      instance?: {
        form?: FormType;
        dialog?: unknown;
        setForm?: (form: unknown) => Promise<unknown>;
      };
    } | null
  )?.instance;

/**
 * We use a type assertion on the dynamic import to ensure
 * the compiler recognizes the props correctly and satisfies strict linting.
 */
const FormBuilder = dynamic(
  async () => {
    // Feature-gated registration of the bcgov components + CHEFS provider before the builder loads.
    const [mod] = await Promise.all([import('@formio/react'), ensureBcgovFormioRegistered()]);
    return mod.FormBuilder;
  },
  { ssr: false },
) as React.ComponentType<FormBuilderProps>;

/** Undo/redo controls the designer hands its parent for the toolbar. */
export interface DesignerHistory {
  canUndo: boolean;
  canRedo: boolean;
  /** True while an undo, redo or import is still loading into the builder. */
  isLoading: boolean;
  undo: () => void;
  redo: () => void;
}

interface DesignerProps {
  onUpdateModel: (data: FormType) => void;
  /** Called with the undo/redo controls whenever they change, and with null on unmount. */
  onHistoryChange?: (history: DesignerHistory | null) => void;
  initialModel?: FormType | null;
  /** Metadata for the export filename (lives in the parent FormForm). */
  formName?: string;
  versionNo?: number | null;
  state?: string | null;
  isDirty?: boolean;
}

const FormDesigner: React.FC<DesignerProps> = ({
  onUpdateModel,
  onHistoryChange,
  initialModel = null,
  formName = '',
  versionNo = null,
  state = null,
  isDirty = false,
}) => {
  const { authenticated, initializing, token } = useKeycloak();
  const dict = useDictionary();
  const { addNotification } = useNotificationStore();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  // Inject the Form.io builder CSS (layered) only while the builder is mounted.
  useFormioV5FormChrome('build');
  const builderRef = useRef<FormioBuilderInstance | null>(null);

  /**
   * Lazy initializer so this runs once and gives the builder's `form` prop a
   * stable reference (satisfies ESLint's `react-hooks/refs` rule). We assume a
   * valid Form.io v5 schema from the engine, so no client-side fix-ups.
   */
  const [stableForm] = useState<FormType>(() => initialModel ?? (newFormSchema() as FormType));

  // Whether any bcgov component is enabled (today just BC File Upload, gated on `files`).
  // Controls whether the 'BC Gov' builder group shows.
  const [bcgovEnabled, setBcgovEnabled] = useState(false);
  useEffect(() => {
    let active = true;
    void ensureBcgovFormioRegistered().then((r) => {
      if (active) setBcgovEnabled(r.filesEnabled);
    });
    return () => {
      active = false;
    };
  }, []);

  const opt = useMemo(
    () => ({
      language: dict.locale,
      i18n: { [dict.locale]: dict },
      useWorker: false,
      display: 'form' as const,
      // The builder's default Submit is drawn but never saved; show only buttons the schema holds.
      noDefaultSubmitButton: true,
      builder: {
        basic: {
          title: 'Basic',
          weight: 0,
          default: true,
        },
        advanced: {
          title: 'Advanced',
          weight: 10,
          default: false,
        },
        data: {
          title: 'Data',
          weight: 20,
          default: false,
        },
        layout: {
          title: 'Layout',
          weight: 30,
          default: false,
        },
        // Only shown when there is at least one enabled bcgov component (currently BC File Upload).
        ...(bcgovEnabled ? { bcgov: { title: 'BC Gov', weight: 5, default: false } } : {}),
        premium: false,
      },
    }),
    [dict, bcgovEnabled],
  );

  const [sidebarEl, setSidebarEl] = useState<HTMLElement | null>(null);

  const { reset: resetHistory, record: recordHistory, step, canUndo, canRedo } = useSchemaHistory();

  // False once unmounted (a version switch), so a late load leaves the next version's edits alone.
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      onHistoryChange?.(null);
    };
  }, [onHistoryChange]);

  // Setting a new form rebuilds the builder DOM, orphaning our previous portal target.
  const refreshSidebar = useCallback(() => {
    const sidebar = (builderRef.current?.element as HTMLElement | undefined)?.querySelector(
      '.builder-sidebar',
    ) as HTMLElement | null;
    if (sidebar) setSidebarEl(sidebar);
  }, []);

  const handleBuilderReady = useCallback(
    (builder: FormioBuilderInstance) => {
      builderRef.current = builder;
      refreshSidebar();
      const form = webformBuilder(builder)?.form;
      if (form) resetHistory(structuredClone(form) as FormType);
    },
    [refreshSidebar, resetHistory],
  );

  // Form.io's `builder.form` getter returns the initial definition, not live edits, so we
  // track the latest schema from onChange — export reads this so unsaved changes are included.
  const liveSchemaRef = useRef<FormType | null>(null);
  // The callback changes when a save lands. A handler given to @formio/react is never detached, and a
  // load can outlast the save, so both must reach the current one.
  const currentOnUpdateModel = useRef(onUpdateModel);
  useEffect(() => {
    currentOnUpdateModel.current = onUpdateModel;
  }, [onUpdateModel]);
  const handleChange = useCallback(
    (schema: FormType) => {
      liveSchemaRef.current = schema;
      // A dropped component is only placed once its edit dialog is saved, and Form.io closes the dialog first.
      if (!webformBuilder(builderRef.current)?.dialog) recordHistory(schema);
      currentOnUpdateModel.current(schema);
    },
    [recordHistory],
  );

  // Update the EXISTING builder in place. Re-creating @formio/react's FormBuilder
  // (by changing `initialForm`/`key`) orphans the underlying instance, and its
  // unguarded `updateComponent` handler then reads `builder.instance.form` on the
  // dead instance, crashing the component-edit dialog. `setForm` avoids all that.
  // Returns the form as Form.io now holds it (it fills in component defaults), for the history to compare.
  const loadSchema = useCallback(
    async (schema: FormType): Promise<FormType> => {
      const builder = webformBuilder(builderRef.current);
      if (!builder?.setForm) throw new Error('Form builder is not ready');
      // Form.io mutates the form it is given, so hand it a copy and keep history snapshots intact.
      await builder.setForm(structuredClone(schema));
      if (!active.current) return schema;
      refreshSidebar();
      liveSchemaRef.current = schema;
      currentOnUpdateModel.current(schema);
      return structuredClone(builder.form ?? schema);
    },
    [refreshSidebar],
  );

  // Undo, redo and import load one after another, so fast clicks cannot finish out of order.
  const loadQueue = useRef<Promise<unknown>>(Promise.resolve());
  const [pendingLoads, setPendingLoads] = useState(0);
  const enqueue = useCallback(
    (load: () => Promise<unknown>, errorText: string) => {
      setPendingLoads((n) => n + 1);
      loadQueue.current = loadQueue.current
        .then(() => active.current && load())
        .catch((err: unknown) =>
          addNotification({ text: errorText, type: 'error', consoleError: err }),
        )
        .finally(() => setPendingLoads((n) => n - 1));
    },
    [addNotification],
  );

  useEffect(() => {
    onHistoryChange?.({
      canUndo,
      canRedo,
      isLoading: pendingLoads > 0,
      undo: () => enqueue(() => step(-1, loadSchema), dict.form.undoError),
      redo: () => enqueue(() => step(1, loadSchema), dict.form.undoError),
    });
  }, [
    onHistoryChange,
    canUndo,
    canRedo,
    pendingLoads,
    enqueue,
    step,
    loadSchema,
    dict.form.undoError,
  ]);

  // Export the live builder design (may be unsaved): normalize it to a clean,
  // portable form definition, then download.
  const handleExport = useCallback(() => {
    if (!token) return;
    try {
      const schema = (liveSchemaRef.current ?? stableForm) as Record<string, unknown>;
      const clean = normalizeSchema(schema);
      const blob = new Blob([JSON.stringify(clean, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = buildExportFilename(formName, versionNo, state, isDirty);
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      addNotification({
        text: isSessionExpired(err)
          ? dict.general.sessionExpired
          : dict.form.invalidJson || 'Invalid JSON format.',
        type: 'error',
      });
    }
  }, [
    token,
    formName,
    versionNo,
    state,
    isDirty,
    stableForm,
    addNotification,
    dict.form.invalidJson,
    dict.general.sessionExpired,
  ]);

  const handleImportClick = useCallback(() => fileInputRef.current?.click(), []);

  // Upload a schema file → normalize it → load the result into the builder.
  const handleFileSelected = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = ''; // reset so selecting the same file again still fires onChange
      if (!file || !token) return;
      try {
        const raw = JSON.parse(await file.text()) as Record<string, unknown>;
        const transformed = normalizeSchema(raw) as FormType;
        enqueue(async () => recordHistory(await loadSchema(transformed)), dict.form.invalidJson);
      } catch (err) {
        addNotification({
          text: isSessionExpired(err)
            ? dict.general.sessionExpired
            : dict.form.invalidJson || 'Invalid JSON format.',
          type: 'error',
        });
      }
    },
    [
      token,
      enqueue,
      loadSchema,
      recordHistory,
      addNotification,
      dict.form.invalidJson,
      dict.general.sessionExpired,
    ],
  );

  if (initializing) {
    return <CenteredProgress label={dict.form.loading} />;
  }

  if (!authenticated) {
    return <div className="p-5 text-center">{dict.general.loginRequired}</div>;
  }

  return (
    // An edit made while an undo, redo or import loads would be lost, so the builder takes no input until it is done.
    <section
      className="p-4 w-100 min-vh-100 position-relative"
      inert={pendingLoads > 0}
      aria-busy={pendingLoads > 0}
    >
      {sidebarEl &&
        createPortal(
          <div
            className="p-2 mt-2 border-top bg-light"
            style={{ position: 'sticky', top: 'var(--app-header-height)' }}
          >
            <button
              className="mb-2 d-block btn btn-sm btn-outline-secondary w-100"
              onClick={handleExport}
            >
              {dict.form.exportJson || 'Export JSON'}
            </button>
            <button
              className="d-block btn btn-sm btn-outline-secondary w-100"
              onClick={handleImportClick}
            >
              {dict.form.importJson || 'Import JSON'}
            </button>
          </div>,
          sidebarEl,
        )}

      <input
        ref={fileInputRef}
        type="file"
        accept="application/json,.json"
        className="d-none"
        data-testid="designer-import-file"
        onChange={handleFileSelected}
      />

      <FormBuilder
        initialForm={stableForm}
        options={opt}
        onChange={handleChange}
        onBuilderReady={handleBuilderReady}
      />
    </section>
  );
};

export default FormDesigner;
