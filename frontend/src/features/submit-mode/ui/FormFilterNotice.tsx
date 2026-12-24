'use client';

import { InlineAlert } from '@bcgov/design-system-react-components';
import { useDictionary } from '@/app/[lang]/Providers';
import { useFillSession } from '@/src/features/formio-v5/data/useFillSession';
import { useSubmitForm } from '@/src/features/formio-v5/data/useSubmitForm';
import { fillTemplate } from '@/src/shared/util/stringUtils';

type FormFilterNoticeProps = {
  formId: string;
  /** The form's name, from a listed row; undefined when no row is listed. */
  listedName: string | undefined;
  /** Whether the list has been read, so a missing row means there is none. */
  listSettled: boolean;
};

/**
 * Says My Submissions shows one form's submissions, by name. With no row to take the name from, as
 * for someone who has saved nothing yet, it reads the form as its fill page does; a form the caller
 * may not read stays unnamed.
 */
export function FormFilterNotice({
  formId,
  listedName,
  listSettled,
}: Readonly<FormFilterNoticeProps>) {
  const dictMine = useDictionary().mySubmissions;
  const readForm = listSettled && !listedName;
  const form = useSubmitForm(readForm ? formId : '', useFillSession());
  const name = listedName ?? form.data?.name;
  if (!name && !(readForm && form.error)) return null;

  return (
    <div className="mb-3">
      <InlineAlert
        variant="info"
        role="status"
        title={
          name ? fillTemplate(dictMine.formFilter, { form: name }) : dictMine.formFilterUnnamed
        }
        data-testid="my-submissions-form-filter"
      />
    </div>
  );
}
