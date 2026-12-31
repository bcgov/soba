'use client';

import { useMemo, useCallback, useRef, useState } from 'react';
import { Link } from '@bcgov/design-system-react-components';

import type { Dictionary } from '@/src/types/dictionary';
import { ConfirmModal } from '@/src/components/ConfirmModal';
import { Tag, TagColor } from '@/src/components/Tag';
import { DataTable, type Column } from '@/src/components/DataTable';
import { useFormatLongDate } from '@/src/shared/hooks/useFormatLongDate';
import { useDesignFormRead } from '@/src/features/designer/data/useForm';
import { FORM_VERSIONS_LIST_QUERY } from '@/src/shared/list/listQueryMemory';
import { useListQuery } from '@/src/shared/list/useListQuery';
import { useDataTable } from '@/src/shared/list/useDataTable';
import { useFormVersionPage } from '../data/useFormVersions';
import type { SobaFormVersionListItem } from '@/src/types/forms';
import { capitalizeFirstLetter } from '@/src/shared/util/stringUtils';
import { hasPermission } from '@/src/shared/util/permissions';
import { Permissions } from '@/src/types/permissions';

interface FormHistoryTabProps {
  dict: Dictionary;
  formId?: string;
  onSelectVersion: (versionId: string) => void;
  onRestoreVersion: (version: SobaFormVersionListItem) => Promise<boolean>;
  /** Resolves true once the version is gone. The caller reports the outcome. */
  onDeleteVersion: (version: SobaFormVersionListItem) => Promise<boolean>;
  /** Resolves true once the version is published; the caller reports the outcome. */
  onPublishVersion: (version: SobaFormVersionListItem) => Promise<boolean>;
  /** Resolves true once the version is unpublished; the caller reports the outcome. */
  onUnpublishVersion: (version: SobaFormVersionListItem) => Promise<boolean>;
  onNavigateToDesigner?: () => void;
}

type VersionAction = 'publish' | 'unpublish';

function stateToColour(state: string): TagColor {
  if (state === 'published') return 'green';
  return 'grey';
}

export default function FormHistoryTab({
  dict,
  formId,
  onSelectVersion,
  onRestoreVersion,
  onDeleteVersion,
  onPublishVersion,
  onUnpublishVersion,
  onNavigateToDesigner,
}: Readonly<FormHistoryTabProps>) {
  const query = useListQuery(FORM_VERSIONS_LIST_QUERY);
  const versionsResult = useFormVersionPage(formId, {
    offset: query.offset,
    limit: query.pageSize,
    sort: query.sort,
  });
  const { table } = useDataTable(query, versionsResult, dict.form.loadVersionsError);
  const { data: form } = useDesignFormRead(formId);
  const permissions = useMemo(() => {
    return form?.permissions;
  }, [form?.permissions]);
  const formatLongDate = useFormatLongDate();

  const openInDesigner = useCallback(
    (version: SobaFormVersionListItem) => {
      onSelectVersion(version.id);
      onNavigateToDesigner?.();
    },
    [onSelectVersion, onNavigateToDesigner],
  );

  const canDelete = useMemo(() => {
    return hasPermission(permissions, Permissions.design_delete) === true;
  }, [permissions]);

  const [pendingDelete, setPendingDelete] = useState<SobaFormVersionListItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // The prompt stays open on a failure, so the person can try again or back out.
  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setIsDeleting(true);
    try {
      if (await onDeleteVersion(pendingDelete)) setPendingDelete(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const canPublish = useMemo(() => {
    return hasPermission(permissions, Permissions.form_update) === true;
  }, [permissions]);

  const [pendingAction, setPendingAction] = useState<{
    version: SobaFormVersionListItem;
    action: VersionAction;
  } | null>(null);
  const [isActing, setIsActing] = useState(false);
  // isActing lags a render, so a second press in the same task still sees false; this does not.
  const acting = useRef(false);

  const actionText: Record<VersionAction, { title: string; message: string; label: string }> = {
    publish: {
      title: dict.form.publishVersionConfirmTitle,
      message: dict.form.publishVersionConfirmMessage,
      label: dict.form.publish,
    },
    unpublish: {
      title: dict.form.unpublishVersionConfirmTitle,
      message: dict.form.unpublishVersionConfirmMessage,
      label: dict.form.unpublishVersion,
    },
  };

  // The prompt stays open on a failure, so the person can try again or back out.
  const confirmAction = async () => {
    if (!pendingAction || acting.current) return;
    acting.current = true;
    setIsActing(true);
    try {
      const run = pendingAction.action === 'publish' ? onPublishVersion : onUnpublishVersion;
      if (await run(pendingAction.version)) setPendingAction(null);
    } finally {
      acting.current = false;
      setIsActing(false);
    }
  };

  const restore = useCallback(
    (version: SobaFormVersionListItem) => {
      // A restore that failed leaves the designer on the old draft, so staying put is the honest
      // result. The caller reports the failure.
      void onRestoreVersion(version)
        .then((created) => {
          if (created) onNavigateToDesigner?.();
        })
        .catch(() => undefined);
    },
    [onRestoreVersion, onNavigateToDesigner],
  );

  const columns: Column<SobaFormVersionListItem>[] = useMemo(
    () => [
      {
        key: 'versionNo',
        label: dict?.general?.version || 'Version',
        sortField: 'versionNo',
        width: '10%',
      },
      {
        key: 'state',
        label: dict.form?.status || 'Status',
        sortField: 'state',
        render: (version: SobaFormVersionListItem) => (
          <Tag
            data-testid={`${version.id}-status-tag`}
            text={capitalizeFirstLetter(version.state)}
            color={stateToColour(version.state)}
          />
        ),
      },
      {
        key: 'createdBy',
        label: dict.submission?.formList?.columns?.createdBy || 'Created By',
      },
      {
        key: 'created',
        label: dict.submission?.formList?.columns?.createdAt || 'Created Date',
        sortField: 'createdAt',
        render: (version: SobaFormVersionListItem) => (
          <span className="small" data-testid={`${version.id}-created-date`}>
            {formatLongDate(version.createdAt)}
          </span>
        ),
      },
      {
        key: 'actions',
        label: dict.submission?.formList?.columns?.quickLinks || 'Quick Links',
        align: 'start',
        width: '10%',
        render: (version: SobaFormVersionListItem) => (
          <>
            <Link
              className="bcds-react-aria-Link medium false me-2"
              data-testid={`${version.id}-design-link`}
              onPress={() => openInDesigner(version)}
            >
              {dict.header.design}
            </Link>
            <Link
              className="bcds-react-aria-Link medium false me-2"
              data-testid={`${version.id}-newVersionFrom-link`}
              onPress={() => restore(version)}
            >
              {dict.form.newVersionFrom}
            </Link>
            {version.state === 'published' && canPublish && (
              <Link
                className="bcds-react-aria-Link medium false me-2"
                data-testid={`${version.id}-unpublishVersion-link`}
                onPress={() => setPendingAction({ version, action: 'unpublish' })}
              >
                {dict.form.unpublishVersion}
              </Link>
            )}
            {version.state === 'archived' && canPublish && (
              <Link
                className="bcds-react-aria-Link medium false me-2"
                data-testid={`${version.id}-publishVersion-link`}
                onPress={() => setPendingAction({ version, action: 'publish' })}
              >
                {dict.form.publish}
              </Link>
            )}
            {version.state === 'draft' && canDelete && (
              <Link
                className="bcds-react-aria-Link danger medium false me-2"
                data-testid={`${version.id}-deleteVersion-link`}
                onPress={() => setPendingDelete(version)}
              >
                {dict.form.deleteVersion}
              </Link>
            )}
          </>
        ),
      },
    ],
    [dict, formatLongDate, openInDesigner, restore, canDelete, canPublish],
  );

  return (
    <>
      <DataTable<SobaFormVersionListItem>
        {...table}
        columns={columns}
        emptyMessage={dict.form.emptyHistory}
        loadingMessage={dict.general.loading}
        itemName="items"
        caption={dict.form.historyTab}
        keyExtractor={(version) => version.id}
      />
      {pendingDelete && (
        <ConfirmModal
          show
          title={dict.form.deleteVersionConfirmTitle}
          message={dict.form.deleteVersionConfirmMessage.replace(
            '{version}',
            String(pendingDelete.versionNo),
          )}
          confirmLabel={dict.form.deleteVersion}
          onConfirm={() => void confirmDelete()}
          onCancel={() => {
            if (!isDeleting) setPendingDelete(null);
          }}
          pending={isDeleting}
        />
      )}
      {pendingAction && (
        <ConfirmModal
          show
          title={actionText[pendingAction.action].title}
          message={actionText[pendingAction.action].message.replace(
            '{version}',
            String(pendingAction.version.versionNo),
          )}
          confirmLabel={actionText[pendingAction.action].label}
          onConfirm={() => void confirmAction()}
          onCancel={() => {
            if (!isActing) setPendingAction(null);
          }}
          pending={isActing}
        />
      )}
    </>
  );
}
