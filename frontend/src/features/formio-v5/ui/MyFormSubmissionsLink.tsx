'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useRouteOpens } from '@/src/app/routing/useRouteOpens';
import { listLink, MY_SUBMISSIONS_LIST_QUERY } from '@/src/shared/list/listQueryMemory';
import { getLocaleFromPath } from '@/src/shared/util/locale';

/**
 * A link from a fill page to the caller's drafts and submissions of its form, shown only where My
 * Submissions opens for them. A plain link, so the page's leave guard asks before it is followed.
 */
export function MyFormSubmissionsLink({
  formId,
  label,
}: Readonly<{ formId: string; label: string }>) {
  const locale = getLocaleFromPath(usePathname());
  const path = `/${locale}/my-submissions`;
  if (!useRouteOpens(path, locale)) return null;
  return (
    <Link
      href={listLink(path, MY_SUBMISSIONS_LIST_QUERY, { formId })}
      data-testid="submission-fill-my-submissions"
    >
      {label}
    </Link>
  );
}
