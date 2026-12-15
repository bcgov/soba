'use client';

import { useId, useMemo, useState } from 'react';
import { Button, ButtonGroup, InlineAlert } from '@bcgov/design-system-react-components';
import { DataTable, type Column } from '@/src/components/DataTable';
import {
  ListPageActions,
  ListPageToolbar,
  ResetFiltersButton,
} from '@/src/components/ListPageLayout';
import { ListPageSearchField } from '@/src/components/ListPageSearchField';
import { RowActionButton } from '@/src/components/RowActionButton';
import { SecondaryText } from '@/src/components/SecondaryText';
import { useUserSearchAllowed } from '@/src/features/user-search/data/useUserSearch';
import { FORM_PERMISSIONS_LIST_QUERY, scopedListQuery } from '@/src/shared/list/listQueryMemory';
import { useDataTable } from '@/src/shared/list/useDataTable';
import { useListQuery } from '@/src/shared/list/useListQuery';
import type { Dictionary } from '@/src/types/dictionary';
import type { FormGroupSource, FormPermissionsMember } from '@/src/types/formPermissions';
import { useFormPermissions } from '../data/useFormPermissions';
import { FormGroupChip, FormGroupChips } from './FormGroupChip';
import FormPermissionsForm from './FormPermissionsForm';
import styles from './FormPermissions.module.css';

/** What opens under the table: nothing, the add form, or the edit form for one membership's id. */
type FormView = null | 'add' | { membershipId: string };

const LEGEND_ORDER: FormGroupSource[] = ['workspace', 'added', 'removed'];

export interface FormPermissionsTabProps {
  dict: Dictionary;
  formId: string;
}

/**
 * A form's Permissions tab: who is in which workspace group on this form, and the form's own
 * changes to that, which reach no other form or workspace.
 */
export function FormPermissionsTab({ dict, formId }: Readonly<FormPermissionsTabProps>) {
  const t = dict.formPermissions;
  const listSpec = useMemo(() => scopedListQuery(FORM_PERMISSIONS_LIST_QUERY, formId), [formId]);
  const query = useListQuery(listSpec);
  const result = useFormPermissions(formId, {
    offset: query.offset,
    limit: query.pageSize,
    sort: query.sort,
    q: query.q,
  });
  const { table } = useDataTable(query, result, t.loadError);
  // People are added by finding them with user search.
  const searchAllowed = useUserSearchAllowed();
  const [formView, setFormView] = useState<FormView>(null);
  const searchHelpId = useId();

  const columns: Column<FormPermissionsMember>[] = useMemo(
    () => [
      {
        key: 'name',
        label: t.columns.name,
        width: '25%',
        sortField: 'displayLabel',
        render: (member) => (
          <span data-testid={`form-member-name-${member.membershipId}`}>
            {member.displayLabel ?? t.unnamed}
          </span>
        ),
      },
      {
        key: 'email',
        label: t.columns.email,
        width: '25%',
        render: (member) => member.email ?? '',
      },
      {
        key: 'groups',
        label: t.columns.groups,
        render: (member) =>
          member.groups.length === 0 ? (
            <span>{t.noGroups}</span>
          ) : (
            <FormGroupChips>
              {member.groups.map((group) => (
                <FormGroupChip
                  key={group.id}
                  dict={dict}
                  name={group.name}
                  source={group.source}
                  data-testid={`form-member-group-${member.membershipId}-${group.id}`}
                />
              ))}
            </FormGroupChips>
          ),
      },
      {
        key: 'actions',
        label: t.columns.actions,
        width: '15%',
        align: 'start',
        render: (member) => (
          <ButtonGroup ariaLabel={t.columns.actions}>
            <RowActionButton
              onPress={() => setFormView({ membershipId: member.membershipId })}
              aria-label={`${t.editGroups}: ${member.displayLabel ?? t.unnamed}`}
              data-testid={`edit-form-member-button-${member.membershipId}`}
            >
              {t.editGroups}
            </RowActionButton>
          </ButtonGroup>
        ),
      },
    ],
    [dict, t],
  );

  const editingId = formView && formView !== 'add' ? formView.membershipId : undefined;

  return (
    <div className={styles.tab} data-testid="form-permissions-tab">
      <InlineAlert
        title={t.scopeTitle}
        description={t.scopeNotice}
        variant="info"
        data-testid="form-permissions-scope"
      />

      <ListPageToolbar>
        <ListPageSearchField
          value={query.searchInput}
          onChange={query.setSearchInput}
          onSubmit={query.commitSearch}
          aria-describedby={searchHelpId}
          testIdPrefix="form-permissions"
        />
        <ResetFiltersButton onPress={query.clear} testId="form-permissions-clear-filters" />
        {searchAllowed && (
          <ListPageActions>
            <Button
              variant="primary"
              data-testid="add-form-member-button"
              onPress={() => setFormView((view) => (view === 'add' ? null : 'add'))}
            >
              {t.addPerson}
            </Button>
          </ListPageActions>
        )}
      </ListPageToolbar>
      {/* Below the toolbar rather than under the field, so the buttons stay level with the input. */}
      <p id={searchHelpId} className={styles.searchHelp} data-testid="form-permissions-search-help">
        <SecondaryText>{t.searchHelp}</SecondaryText>
      </p>

      <div className={styles.legend} data-testid="form-permissions-legend">
        <p className={styles.legendIntro}>{t.legendIntro}</p>
        <ul className={styles.legendList}>
          {LEGEND_ORDER.map((source) => (
            <li key={source} className={styles.legendItem}>
              <FormGroupChip dict={dict} name={t.legendSample} source={source} />
              <span>{t.legend[source]}</span>
            </li>
          ))}
        </ul>
      </div>

      <DataTable<FormPermissionsMember>
        {...table}
        columns={columns}
        emptyMessage={query.q ? t.noMatches : t.empty}
        loadingMessage={dict.general.loading}
        itemName="items"
        keyExtractor={(member) => member.membershipId}
      />

      {formView && (
        <FormPermissionsForm
          key={editingId ?? 'add'}
          dict={dict}
          formId={formId}
          membershipId={editingId}
          onDone={() => setFormView(null)}
        />
      )}
    </div>
  );
}

export default FormPermissionsTab;
