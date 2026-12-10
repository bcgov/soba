import type { FormType } from '@formio/react';
import { patchFileComponents } from './patchFileComponents';

/**
 * A copy of a form schema whose file components show file names without download links or image
 * previews, at any depth.
 */
export const withFilesUploadOnly = (schema: FormType): FormType =>
  patchFileComponents(schema, { uploadOnly: true, image: false });
