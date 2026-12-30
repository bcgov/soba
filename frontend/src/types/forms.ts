import type { FormType } from '@formio/react';
import type {
  CreateFormBody,
  UpdateFormBody,
  FormListItem,
  FormResponse,
  FormVersionListItem,
  FormVersionResponse,
  FormVersionSchemaResponse,
  FormWithPermissionsResponse,
  FormWithVersionResponse,
} from '@soba/lib';

export type {
  FormVersionLookupResponse,
  FormVersionSummary,
  FormWithPermissionsResponse,
  ListFormsResponse,
  ListFormVersionsResponse,
  ListMyFormsResponse,
  MyFormListItem,
  SubmitFillBundle,
  SubmitFormVersionSchemaResponse,
  SubmissionDataDocument,
  SubmitFormResponse,
  SubmitterForm,
} from '@soba/lib';

export type {
  CreateFormBody,
  UpdateFormBody,
  FormListItem,
  FormResponse,
  FormVersionListItem,
  FormVersionResponse,
  FormWithVersionResponse,
};

export type SobaFormType = Partial<CreateFormBody> & Partial<UpdateFormBody>;

/** A new form as the dialog fills it in; the API call adds the workspace and the form engine. */
export type CreateFormFields = Omit<CreateFormBody, 'workspaceId' | 'formEngineCode'>;

export type CreateSobaFormioFormResponse = FormWithVersionResponse;

export type SobaResponseFormType = FormResponse;

export type SobaFormDetail = FormWithPermissionsResponse;

export type SobaFormSummary = FormListItem;

export type SobaFormVersionType = FormVersionResponse;

/** A version's schema, with the revision number it was read or written at. */
export type SobaFormVersionSchema = Omit<FormVersionSchemaResponse, 'schema'> & {
  schema: FormType;
};

export type SobaFormVersionListItem = FormVersionListItem;
