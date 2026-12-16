'use client';

import { useCallback } from 'react';
import { navLink } from '@/src/shared/list/listQueryMemory';
import { usePathname, useRouter } from 'next/navigation';
import { InlineAlert } from '@bcgov/design-system-react-components';
import { CenteredProgress } from '@/app/ui/base/CenteredProgress';
import { ListPageAuthGate } from '@/src/components/ListPageLayout';
import { useKeycloak } from '@/lib/hooks/useKeycloak';
import { useDictionary } from '@/app/[lang]/Providers';
import { useNotificationStore } from '@/lib/hooks/useNotificationStore';
import { getLocaleFromPath } from '@/src/shared/util/locale';
import { useFeatureScope } from '../data/useAdminData';
import { useIsSobaAdmin } from '../useIsSobaAdmin';
import { FeatureScopeForm } from './FeatureScopeForm';
import styles from './AdminPanel.module.css';

type FeatureScopePanelProps = {
  /** Feature codes with `scoped` availability, resolved server-side from `/meta/features`. */
  scopedFeatureCodes: string[];
  featureScopeId: string;
};

/** The Manage page for one feature scope. New scopes are created under the list instead. */
export function FeatureScopePanel({
  scopedFeatureCodes,
  featureScopeId,
}: Readonly<FeatureScopePanelProps>) {
  const dict = useDictionary();
  const dictScopes = dict.admin.featureScopes;
  const { authenticated } = useKeycloak();
  const { isSobaAdmin, initializing } = useIsSobaAdmin();
  const { addNotification } = useNotificationStore();
  const router = useRouter();
  const pathname = usePathname();
  const locale = getLocaleFromPath(pathname);

  const reportLoadError = useCallback(
    (cause: unknown) => {
      addNotification({ text: dictScopes.loadError, type: 'error', consoleError: cause });
    },
    [addNotification, dictScopes.loadError],
  );
  const { featureScope, isLoading } = useFeatureScope(
    featureScopeId,
    scopedFeatureCodes.length > 0,
    reportLoadError,
  );

  if (initializing) {
    return <CenteredProgress label={dict.general.loading} />;
  }

  if (!authenticated) {
    return <ListPageAuthGate>{dict.general.notAuthenticated}</ListPageAuthGate>;
  }

  if (!isSobaAdmin) {
    return <ListPageAuthGate>{dict.admin.forbidden}</ListPageAuthGate>;
  }

  if (isLoading) {
    return <CenteredProgress label={dict.general.loading} />;
  }

  // The scope's own feature has to be one this deployment scopes, or there is nothing to grant.
  const unavailable =
    scopedFeatureCodes.length === 0 ||
    (featureScope !== null && !scopedFeatureCodes.includes(featureScope.featureCode));

  return (
    <div>
      <p className={styles.panelIntro}>{dictScopes.intro}</p>
      {unavailable ? (
        <InlineAlert
          description={dictScopes.noScopedFeatures}
          title={dictScopes.featureCodeLabel}
          variant="info"
          data-testid="feature-scope-none"
        />
      ) : null}
      {/* Editing without the record would post the empty form as a new scope. */}
      {!unavailable && featureScope === null ? (
        <InlineAlert
          description={dictScopes.loadError}
          title={dictScopes.manageHeading}
          variant="warning"
          data-testid="feature-scope-load-error"
        />
      ) : null}
      {!unavailable && featureScope !== null ? (
        <FeatureScopeForm
          scopedFeatureCodes={scopedFeatureCodes}
          featureScope={featureScope}
          onDone={() => router.push(navLink(`/${locale}/admin/feature-scopes`))}
        />
      ) : null}
    </div>
  );
}

export default FeatureScopePanel;
