import type { FormType } from '@formio/react';
import { patchFileComponents } from './patchFileComponents';

/**
 * A copy of a form schema whose file components only show their files, at any depth. Removing a file
 * deletes it at once, before the form is saved, and uploads belong to a submitter's open submission.
 */
export const withFilesReadOnly = (schema: FormType): FormType =>
  patchFileComponents(schema, { disabled: true });
