'use client';

import { useCallback, useEffect, useState, type Key } from 'react';
import {
  Button,
  Form,
  InlineAlert,
  Select,
  TextField,
} from '@bcgov/design-system-react-components';
import { useKeycloak } from '@/lib/hooks/useKeycloak';
import { useDictionary } from '@/app/[lang]/Providers';
import { useNotificationStore } from '@/lib/hooks/useNotificationStore';
import { TabFormSection } from '@/src/features/workspaces/ui/TabForm';
import styles from '@/src/features/workspaces/ui/WorkspaceForm.module.css';
import { isUuid } from '@/src/shared/util/uuid';
import type { FeatureScopeItem, FeatureScopeStatus, FeatureScopeType } from '@/src/types/admin';
import { useFeatureScopeWriter } from '../data/useAdminData';

type FeatureScopeFormProps = {
  scopedFeatureCodes: string[];
  /** The record being edited, or null to create one. Seeds the fields on mount. */
  featureScope: FeatureScopeItem | null;
  /** Told whether a save is running, so the opener can stop it closing the form mid-save. */
  onSavingChange?: (saving: boolean) => void;
  /** Called on cancel or after a successful save. */
  onDone: () => void;
};

/** The fields and actions for one feature scope. The Manage page shows it under its own heading. */
export function FeatureScopeForm({
  scopedFeatureCodes,
  featureScope,
  onSavingChange,
  onDone,
}: Readonly<FeatureScopeFormProps>) {
  const isEdit = featureScope !== null;
  const dict = useDictionary();
  const dictScopes = dict.admin.featureScopes;
  const { token } = useKeycloak();
  const { addNotification } = useNotificationStore();
  const scopeWriter = useFeatureScopeWriter();

  const [featureCode, setFeatureCode] = useState(
    featureScope?.featureCode ?? scopedFeatureCodes[0] ?? '',
  );
  const [scopeType, setScopeType] = useState<FeatureScopeType>(
    featureScope?.scopeType ?? 'workspace',
  );
  const [scopeId, setScopeId] = useState(featureScope?.scopeId ?? '');
  const [status, setStatus] = useState<FeatureScopeStatus>(featureScope?.status ?? 'active');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    onSavingChange?.(saving);
    return () => onSavingChange?.(false);
  }, [saving, onSavingChange]);

  const canSave = Boolean(token) && !saving && isUuid(scopeId.trim()) && featureCode.trim() !== '';

  const handleSubmit = useCallback(async () => {
    if (!token || !canSave) return;
    setSaving(true);
    try {
      await scopeWriter.upsert(token, {
        featureCode: featureCode.trim(),
        scopeType,
        scopeId: scopeId.trim(),
        status,
      });
      addNotification({ text: dictScopes.saveSuccess, type: 'success' });
      onDone();
    } catch (cause) {
      addNotification({ text: dictScopes.saveError, type: 'error', consoleError: cause });
    } finally {
      setSaving(false);
    }
  }, [
    token,
    canSave,
    featureCode,
    scopeType,
    scopeId,
    status,
    scopeWriter,
    onDone,
    addNotification,
    dictScopes.saveSuccess,
    dictScopes.saveError,
  ]);

  return (
    <Form
      className={styles.fieldStack}
      onSubmit={(event) => {
        event.preventDefault();
        handleSubmit().catch(() => undefined);
      }}
    >
      <Select
        items={scopedFeatureCodes.map((code) => ({ id: code, label: code }))}
        label={dictScopes.featureCodeLabel}
        selectionMode="single"
        size="medium"
        isRequired
        isDisabled={saving || isEdit}
        value={featureCode}
        onChange={(key: Key | null) => setFeatureCode(key?.toString() ?? '')}
        data-testid="feature-scope-code"
      />
      <Select
        items={[
          { id: 'workspace', label: dictScopes.scopeTypes.workspace },
          { id: 'form', label: dictScopes.scopeTypes.form },
        ]}
        label={dictScopes.scopeTypeLabel}
        selectionMode="single"
        size="medium"
        isRequired
        isDisabled={saving || isEdit}
        value={scopeType}
        onChange={(key: Key | null) =>
          setScopeType((key?.toString() as FeatureScopeType) ?? 'workspace')
        }
        data-testid="feature-scope-type"
      />
      <TextField
        label={dictScopes.scopeIdLabel}
        description={dictScopes.scopeIdHint}
        value={scopeId}
        onChange={setScopeId}
        isRequired
        isDisabled={saving || isEdit}
        data-testid="feature-scope-id"
      />
      <Select
        items={[
          { id: 'active', label: dictScopes.statuses.active },
          { id: 'inactive', label: dictScopes.statuses.inactive },
        ]}
        label={dictScopes.statusLabel}
        selectionMode="single"
        size="medium"
        isRequired
        isDisabled={saving}
        value={status}
        onChange={(key: Key | null) =>
          setStatus((key?.toString() as FeatureScopeStatus) ?? 'active')
        }
        data-testid="feature-scope-status"
      />
      <InlineAlert
        description={dictScopes.warning}
        title={dictScopes.warningTitle}
        variant="warning"
        data-testid="feature-scope-warning"
      />
      <div className={styles.actions}>
        <Button
          type="submit"
          variant="primary"
          isDisabled={!canSave}
          data-testid="feature-scope-save"
        >
          {dictScopes.save}
        </Button>
        <Button
          variant="secondary"
          isDisabled={saving}
          data-testid="feature-scope-cancel"
          onPress={onDone}
        >
          {dictScopes.cancel}
        </Button>
      </div>
    </Form>
  );
}

type FeatureScopeCreateFormProps = {
  scopedFeatureCodes: string[];
  onSavingChange: (saving: boolean) => void;
  onDone: () => void;
};

/** The create form, opened under the feature access table. */
export function FeatureScopeCreateForm({
  scopedFeatureCodes,
  onSavingChange,
  onDone,
}: Readonly<FeatureScopeCreateFormProps>) {
  const dict = useDictionary();
  return (
    <TabFormSection
      heading={dict.admin.featureScopes.createHeading}
      testId="feature-scope-add-form"
    >
      <FeatureScopeForm
        scopedFeatureCodes={scopedFeatureCodes}
        featureScope={null}
        onSavingChange={onSavingChange}
        onDone={onDone}
      />
    </TabFormSection>
  );
}
