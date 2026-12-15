'use client';

import { useCallback, useEffect, useMemo, useState, type Key } from 'react';
import { Select, TextField } from '@bcgov/design-system-react-components';
import { JOB_STATUSES } from '@soba/lib';
import { usePathname, useRouter } from 'next/navigation';
import { DataTable, type Column } from '@/src/components/DataTable';
import {
  ListPageFilterField,
  ListPageToolbar,
  ResetFiltersButton,
} from '@/src/components/ListPageLayout';
import { RowActionButton } from '@/src/components/RowActionButton';
import { StatusTag } from '@/src/components/StatusTag';
import { useDictionary } from '@/app/[lang]/Providers';
import { getLocaleFromPath } from '@/src/shared/util/locale';
import { fillTemplate } from '@/src/shared/util/stringUtils';
import { useFormatLongDateTime } from '@/src/shared/hooks/useFormatLongDate';
import { JOBS_LIST_QUERY, type ListQueryParams } from '@/src/shared/list/listQueryMemory';
import { SEARCH_PAUSE_MS, useListQuery } from '@/src/shared/list/useListQuery';
import { useDebouncedCallback } from '@/src/shared/hooks/useDebouncedCallback';
import { useDataTable } from '@/src/shared/list/useDataTable';
import type { JobFilters, JobListItem } from '@/src/types/admin';
import { useJobs, useJobTypes } from '../data/useAdminData';
import { isInvalidUuidInput, isUuid } from '@/src/shared/util/uuid';
import { jobStatusVariant, jobTypeLabel, toJobStatus } from '@/src/features/jobs/jobs';
import styles from './AdminPanel.module.css';

const ALL = 'all';
const ERROR_PREVIEW_LENGTH = 80;
const ID_FIELDS = ['workspaceId', 'formId', 'submissionId'] as const;

const toId = (raw: string | undefined): string | undefined =>
  raw && isUuid(raw) ? raw : undefined;

/** The filters the URL holds that the API accepts; anything else is dropped. */
const toJobFilters = (params: ListQueryParams): JobFilters => ({
  status: toJobStatus(params.status),
  type: params.type?.trim() || undefined,
  workspaceId: toId(params.workspaceId),
  formId: toId(params.formId),
  submissionId: toId(params.submissionId),
});

const asParams = (filters: JobFilters): ListQueryParams =>
  Object.fromEntries(
    Object.entries(filters).filter((entry): entry is [string, string] => !!entry[1]),
  );

const filtersKey = (filters: JobFilters): string => JSON.stringify(asParams(filters));

/** The fields as typed, before they apply. */
type Draft = Record<'status' | 'type' | (typeof ID_FIELDS)[number], string>;

const draftOf = (filters: JobFilters): Draft => ({
  status: filters.status ?? ALL,
  type: filters.type ?? ALL,
  workspaceId: filters.workspaceId ?? '',
  formId: filters.formId ?? '',
  submissionId: filters.submissionId ?? '',
});

/** The draft as filters; an id that is not yet a full uuid is left out. */
const filtersOf = (draft: Draft): JobFilters => ({
  status: toJobStatus(draft.status),
  type: draft.type === ALL ? undefined : draft.type,
  workspaceId: toId(draft.workspaceId.trim()),
  formId: toId(draft.formId.trim()),
  submissionId: toId(draft.submissionId.trim()),
});

type JobFilterFormProps = Readonly<{
  filters: JobFilters;
  typeOptions: { id: string; label: string }[];
  onSearch: (filters: JobFilters) => void;
  onClear: () => void;
}>;

/**
 * A select applies at once; an id applies once typing pauses and it is a full uuid. Applying
 * leaves out any id still marked invalid. The fields stay enabled while the list loads: a control
 * that is disabled under the pointer drops keyboard focus.
 */
function JobFilterForm({ filters, typeOptions, onSearch, onClear }: JobFilterFormProps) {
  const dict = useDictionary();
  const dictJobs = dict.jobs;
  const dictAdmin = dict.admin.jobs;
  const [draft, setDraft] = useState(() => draftOf(filters));
  // The URL filters the fields last showed. A change from elsewhere, such as Back or a link,
  // reseeds them; the form's own changes and Reset do not, so the form keeps focus.
  const [shownKey, setShownKey] = useState(() => filtersKey(filters));
  const urlKey = filtersKey(filters);
  if (urlKey !== shownKey) {
    setShownKey(urlKey);
    setDraft(draftOf(filters));
  }

  const apply = useCallback(
    (next: Draft) => {
      const key = filtersKey(filtersOf(next));
      if (key === shownKey) return;
      setShownKey(key);
      onSearch(filtersOf(next));
    },
    [shownKey, onSearch],
  );

  // A draft replaced before the pause ends, such as by Back reseeding the fields, does not apply.
  const { run: scheduleApply, cancel: cancelPendingApply } = useDebouncedCallback((next: Draft) => {
    if (next === draft) apply(next);
  }, SEARCH_PAUSE_MS);

  const setId = (field: (typeof ID_FIELDS)[number]) => (value: string) => {
    const next = { ...draft, [field]: value };
    setDraft(next);
    if (!isInvalidUuidInput(value)) scheduleApply(next);
  };
  const choose = (field: 'status' | 'type') => (key: Key | null) => {
    const next = { ...draft, [field]: key?.toString() ?? ALL };
    cancelPendingApply();
    setDraft(next);
    apply(next);
  };

  const statusOptions = useMemo(
    () => [
      { id: ALL, label: dictJobs.allStatuses },
      ...JOB_STATUSES.map((value) => ({ id: value, label: dictJobs.statuses[value] })),
    ],
    [dictJobs.allStatuses, dictJobs.statuses],
  );

  const labels: Record<(typeof ID_FIELDS)[number], string> = {
    workspaceId: dictAdmin.workspaceIdLabel,
    formId: dictAdmin.formIdLabel,
    submissionId: dictAdmin.submissionIdLabel,
  };

  return (
    <ListPageToolbar>
      <ListPageFilterField>
        <Select
          size="medium"
          label={dictJobs.statusFilter}
          items={statusOptions}
          selectedKey={draft.status}
          onSelectionChange={choose('status')}
          data-testid="jobs-status-filter"
        />
      </ListPageFilterField>
      <ListPageFilterField>
        <Select
          size="medium"
          label={dictJobs.typeFilter}
          items={[{ id: ALL, label: dictJobs.allTypes }, ...typeOptions]}
          selectedKey={draft.type}
          onSelectionChange={choose('type')}
          data-testid="jobs-type-filter"
        />
      </ListPageFilterField>
      {ID_FIELDS.map((field) => (
        <ListPageFilterField key={field}>
          <TextField
            label={labels[field]}
            value={draft[field]}
            onChange={setId(field)}
            isInvalid={isInvalidUuidInput(draft[field])}
            errorMessage={dictAdmin.invalidId}
            data-testid={`jobs-${field}-filter`}
          />
        </ListPageFilterField>
      ))}
      <ResetFiltersButton
        onPress={() => {
          cancelPendingApply();
          setDraft(draftOf({}));
          setShownKey(filtersKey({}));
          onClear();
        }}
        testId="jobs-clear-filters"
      />
    </ListPageToolbar>
  );
}

/** Every workspace's background jobs, for platform administrators. */
export function JobsPanel() {
  const dict = useDictionary();
  const dictJobs = dict.jobs;
  const dictAdmin = dict.admin.jobs;
  const router = useRouter();
  const locale = getLocaleFromPath(usePathname());
  const formatDateTime = useFormatLongDateTime();
  const types = useJobTypes();

  const query = useListQuery(JOBS_LIST_QUERY);
  const filters = useMemo(() => toJobFilters(query.filters), [query.filters]);
  const jobs = useJobs(filters, { offset: query.offset, limit: query.pageSize, sort: query.sort });
  const { table } = useDataTable(query, jobs, dictJobs.loadError);

  const { setFilters } = query;
  // A filter the API would refuse reads as none; drop it so the URL and the fields agree.
  const accepted = useMemo(() => asParams(filters), [filters]);
  const dropped = Object.keys(query.filters).length !== Object.keys(accepted).length;
  useEffect(() => {
    if (dropped) setFilters(accepted);
  }, [dropped, accepted, setFilters]);

  const typeLabel = useCallback((type: string) => jobTypeLabel(type, dict, types), [dict, types]);

  const typeOptions = useMemo(
    () => types.map((item) => ({ id: item.type, label: typeLabel(item.type).text })),
    [types, typeLabel],
  );

  const openJob = useCallback(
    (job: JobListItem) => router.push(`/${locale}/admin/jobs/${job.id}`),
    [router, locale],
  );

  const columns: Column<JobListItem>[] = useMemo(
    () => [
      {
        key: 'createdAt',
        label: dictJobs.columns.created,
        sortField: 'createdAt',
        sortDefaultDirection: 'desc',
        render: (job) => (
          <RowActionButton
            main
            aria-label={fillTemplate(dictJobs.viewLabel, {
              type: typeLabel(job.type).text,
              created: formatDateTime(job.createdAt),
            })}
            data-testid={`job-link-${job.id}`}
            onPress={() => openJob(job)}
          >
            {formatDateTime(job.createdAt)}
          </RowActionButton>
        ),
      },
      {
        key: 'type',
        label: dictJobs.columns.type,
        render: (job) => {
          const label = typeLabel(job.type);
          return <span lang={label.lang}>{label.text}</span>;
        },
      },
      {
        key: 'status',
        label: dictJobs.columns.status,
        render: (job) => (
          <StatusTag
            label={dictJobs.statuses[job.status]}
            variant={jobStatusVariant(job.status)}
            data-testid={`job-status-${job.id}`}
          />
        ),
      },
      {
        key: 'attempts',
        label: dictJobs.columns.attempts,
        render: (job) =>
          fillTemplate(dictJobs.attemptsValue, {
            attempts: String(job.attempts),
            max: String(job.maxAttempts),
          }),
      },
      {
        // Names only: the ids would wrap over several lines. The job's page shows them.
        key: 'workspace',
        label: dictAdmin.columns.workspace,
        render: (job) => job.workspaceName,
      },
      {
        key: 'form',
        label: dictJobs.columns.form,
        render: (job) => (job.formId ? (job.formName ?? dict.general.unknown) : '—'),
      },
      {
        key: 'finishedAt',
        label: dictJobs.columns.finished,
        sortField: 'finishedAt',
        sortDefaultDirection: 'desc',
        render: (job) => (job.finishedAt ? formatDateTime(job.finishedAt) : '—'),
      },
      {
        key: 'lastError',
        label: dictJobs.columns.lastError,
        render: (job) =>
          job.lastError ? (
            <span lang="en" title={job.lastError}>
              {job.lastError.length > ERROR_PREVIEW_LENGTH
                ? `${job.lastError.slice(0, ERROR_PREVIEW_LENGTH)}…`
                : job.lastError}
            </span>
          ) : (
            '—'
          ),
      },
    ],
    [
      dictJobs,
      dictAdmin.columns.workspace,
      dict.general.unknown,
      typeLabel,
      formatDateTime,
      openJob,
    ],
  );

  const handleSearch = useCallback((next: JobFilters) => setFilters(asParams(next)), [setFilters]);

  return (
    <div className={styles.tabContent}>
      <p className={styles.panelIntro}>{dictAdmin.intro}</p>
      <JobFilterForm
        filters={filters}
        typeOptions={typeOptions}
        onSearch={handleSearch}
        onClear={query.clear}
      />
      <DataTable<JobListItem>
        {...table}
        columns={columns}
        emptyMessage={dictJobs.empty}
        loadingMessage={dict.general.loading}
        itemName={dictJobs.itemName}
        caption={dictJobs.heading}
        keyExtractor={(job) => job.id}
      />
    </div>
  );
}
