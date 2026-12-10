'use client';

import { Link } from '@bcgov/design-system-react-components';
import type { Dictionary } from '@/src/types/dictionary';
import { integrationApiDocsUrl } from '../data/integrationApiDocs';
import styles from './IntegrationApiDetails.module.css';

/** Where a key is used: the integration API address, the header that carries it, and the docs. */
export function IntegrationApiDetails({ dict, url }: Readonly<{ dict: Dictionary; url: string }>) {
  const t = dict.apiKeys;
  const docsUrl = integrationApiDocsUrl();
  return (
    <div className={styles.details} data-testid="api-key-integration-api">
      <p>
        {t.integrationApiLabel} <code data-testid="api-key-integration-url">{url}</code>
      </p>
      <p>{t.integrationApiHeader}</p>
      {docsUrl && (
        <p>
          <Link
            href={docsUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="api-key-integration-docs"
          >
            {t.integrationApiDocs}
          </Link>
        </p>
      )}
    </div>
  );
}
