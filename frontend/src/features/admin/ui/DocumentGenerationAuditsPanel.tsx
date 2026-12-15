'use client';

import { useMemo, useState } from 'react';
import { TextField } from '@bcgov/design-system-react-components';
import { DataTable, type Column } from '@/src/components/DataTable';
import {
  ListPageFilterField,
  ListPageToolbar,
  ResetFiltersButton,
} from '@/src/components/ListPageLayout';
import { SecondaryText } from '@/src/components/SecondaryText';
import { StatusTag } from '@/src/components/StatusTag';
import { useDictionary } from '@/app/[lang]/Providers';
import { useDocumentGenerationAudits } from '../data/useAdminData';
import { DOCGEN_AUDITS_LIST_QUERY } from '@/src/shared/list/listQueryMemory';
import { SEARCH_PAUSE_MS, useListQuery } from '@/src/shared/list/useListQuery';
import { useDebouncedCallback } from '@/src/shared/hooks/useDebouncedCallback';
import { isInvalidUuidInput, isUuid } from '@/src/shared/util/uuid';
import { useDataTable } from '@/src/shared/list/useDataTable';
import type { DocumentGenerationAuditItem } from '@/src/types/admin';
import styles from './AdminPanel.module.css';

export function DocumentGenerationAuditsPanel() {
  const dict = useDictionary();
  const dictAudits = dict.admin.audits;

  const [workspaceId, setWorkspaceId] = useState('');
  const [formId, setFormId] = useState('');
  // The filter the fields last applied, which is what the read is keyed on. It follows the fields
  // once typing pauses and they are valid.
  const [filter, setFilter] = useState<{ workspaceId?: string; formId?: string } | null>(null);

  const query = useListQuery(DOCGEN_AUDITS_LIST_QUERY);
  const auditsResult = useDocumentGenerationAudits(filter, {
    offset: query.offset,
    limit: query.pageSize,
    sort: query.sort,
  });
  const { table } = useDataTable(query, auditsResult, dictAudits.loadError);

  // Both ids are sent when filled, so every filled one has to be a uuid or the backend rejects the
  // whole request. Emptying both goes back to the prompt; a partial id keeps the last results.
  const { run: scheduleFilter, cancel: cancelPendingFilter } = useDebouncedCallback(
    (ids: { workspaceId: string; formId: string }) => {
      const filledIds = [ids.workspaceId.trim(), ids.formId.trim()].filter((id) => id !== '');
      if (filledIds.length === 0) {
        setFilter(null);
        return;
      }
      if (!filledIds.every(isUuid)) return;
      // A new filter is a different set of rows, so the page number no longer refers to anything.
      query.setPage(1);
      setFilter({
        workspaceId: ids.workspaceId.trim() || undefined,
        formId: ids.formId.trim() || undefined,
      });
    },
    SEARCH_PAUSE_MS,
  );

  const columns: Column<DocumentGenerationAuditItem>[] = useMemo(
    () => [
      {
        key: 'createdAt',
        label: dictAudits.columns.createdAt,
        sortField: 'createdAt',
        render: (audit) => new Date(audit.createdAt).toLocaleString(dict.locale),
      },
      {
        key: 'outcome',
        label: dictAudits.columns.outcome,
        sortField: 'outcome',
        render: (audit) => (
          <StatusTag
            label={audit.outcome}
            variant={audit.outcome === 'success' ? 'success' : 'neutral'}
            data-testid={`audit-outcome-${audit.id}`}
          />
        ),
      },
      { key: 'mode', label: dictAudits.columns.mode },
      { key: 'backendCode', label: dictAudits.columns.backend },
      {
        key: 'durationMs',
        label: dictAudits.columns.duration,
        sortField: 'durationMs',
        align: 'start',
        render: (audit) => `${audit.durationMs} ms`,
      },
      {
        key: 'detail',
        label: dictAudits.columns.detail,
        render: (audit) => (
          <span className={styles.cellStack}>
            <span>{audit.errorDetail ?? '—'}</span>
            {audit.httpStatus !== null ? (
              <SecondaryText>HTTP {audit.httpStatus}</SecondaryText>
            ) : null}
          </span>
        ),
      },
      {
        key: 'submissionId',
        label: dictAudits.columns.submission,
        render: (audit) => <SecondaryText>{audit.submissionId}</SecondaryText>,
      },
    ],
    [dictAudits.columns, dict.locale],
  );

  return (
    <div className={styles.tabContent}>
      <p className={styles.panelIntro}>{dictAudits.intro}</p>
      <ListPageToolbar>
        <ListPageFilterField>
          <TextField
            label={dictAudits.workspaceIdLabel}
            value={workspaceId}
            onChange={(value) => {
              setWorkspaceId(value);
              scheduleFilter({ workspaceId: value, formId });
            }}
            isInvalid={isInvalidUuidInput(workspaceId)}
            errorMessage={dict.admin.jobs.invalidId}
            data-testid="audits-workspace-id"
          />
        </ListPageFilterField>
        <ListPageFilterField>
          <TextField
            label={dictAudits.formIdLabel}
            value={formId}
            onChange={(value) => {
              setFormId(value);
              scheduleFilter({ workspaceId, formId: value });
            }}
            isInvalid={isInvalidUuidInput(formId)}
            errorMessage={dict.admin.jobs.invalidId}
            data-testid="audits-form-id"
          />
        </ListPageFilterField>
        <ResetFiltersButton
          onPress={() => {
            cancelPendingFilter();
            setWorkspaceId('');
            setFormId('');
            setFilter(null);
          }}
          testId="audits-clear-filters"
        />
      </ListPageToolbar>

      {filter ? (
        <DataTable<DocumentGenerationAuditItem>
          {...table}
          columns={columns}
          emptyMessage={dictAudits.empty}
          loadingMessage={dict.general.loading}
          caption={dictAudits.heading}
          keyExtractor={(audit) => audit.id}
        />
      ) : (
        <SecondaryText>{dictAudits.prompt}</SecondaryText>
      )}
    </div>
  );
}
