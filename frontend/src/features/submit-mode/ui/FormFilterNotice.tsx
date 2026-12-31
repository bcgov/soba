'use client';

import { useState } from 'react';
import { useDictionary } from '@/app/[lang]/Providers';
import { usePageNotices } from '@/src/components/PageHeader';
import { useFillSession } from '@/src/features/formio-v5/data/useFillSession';
import { useSubmitForm } from '@/src/features/formio-v5/data/useSubmitForm';
import { fillTemplate } from '@/src/shared/util/stringUtils';

type FormFilterNoticeProps = {
  formId: string;
  /** The form's name, from a listed row; undefined when no row is listed. */
  listedName: string | undefined;
  /** Whether the list has been read, so a missing row means there is none. */
  listSettled: boolean;
  /** Drops the form filter, keeping the others. */
  onClear: () => void;
};

/**
 * Says, as a page notice, that My Submissions shows one form's submissions, by name. With no row to
 * take the name from, as for someone who has saved nothing yet, it reads the form as its fill page
 * does; a form the caller may not read stays unnamed. Renders nothing itself.
 */
export function FormFilterNotice({
  formId,
  listedName,
  listSettled,
  onClear,
}: Readonly<FormFilterNoticeProps>) {
  const dictMine = useDictionary().mySubmissions;
  // Kept once known: a filter that leaves no rows takes the listed name away.
  const [known, setKnown] = useState<{ name: string | undefined } | null>(null);
  const readForm = listSettled && !listedName && !known;
  const form = useSubmitForm(readForm ? formId : '', useFillSession());
  const name = listedName ?? form.data?.name ?? known?.name;
  const answered = !!name || (readForm && !!form.error);
  if (answered && (!known || known.name !== name)) setKnown({ name });

  usePageNotices([
    !!known && {
      id: 'form-filter',
      variant: 'info' as const,
      body: name ? fillTemplate(dictMine.formFilter, { form: name }) : dictMine.formFilterUnnamed,
      action: { label: dictMine.showAllForms, onPress: onClear },
    },
  ]);

  return null;
}
