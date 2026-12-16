import { z } from 'zod';
import {
  inheritableSettingsSchemas,
  type InheritableSettings,
  type SetInheritableSettingsBody,
  type WorkspaceSettings,
} from './inheritable';

/** URL segment of the group, shared by the routes, the SWR keys and the OpenAPI component names. */
export const CONFIRMATION_SETTINGS_KEY = 'confirmation';

/** The feature that gates the group: its routes, its card and every setting in it. */
export const CONFIRMATION_SCREEN_FEATURE = 'confirmation-screen';

/** What the confirmation screen offers a submitter. A save sends every setting in the group. */
export const ConfirmationSettingsSchema = z.object({
  allowSubmitterEmailCopy: z.boolean(),
  showConfirmationId: z.boolean(),
  showSubmissionAnswers: z.boolean(),
  allowSubmitterPrint: z.boolean(),
  allowSubmissionUrlSharing: z.boolean(),
});
export type ConfirmationSettings = z.infer<typeof ConfirmationSettingsSchema>;
export type ConfirmationSetting = keyof ConfirmationSettings;

export const CONFIRMATION_SETTINGS = Object.keys(
  ConfirmationSettingsSchema.shape,
) as readonly ConfirmationSetting[];

const schemas = inheritableSettingsSchemas(ConfirmationSettingsSchema);

/** A workspace's confirmation settings, as read and as saved. */
export const WorkspaceConfirmationSettingsSchema = schemas.workspace;
export const FormConfirmationSettingsSchema = schemas.form;
export const SetFormConfirmationSettingsBodySchema = schemas.formBody;

export type WorkspaceConfirmationSettings = WorkspaceSettings<ConfirmationSettings>;
export type FormConfirmationSettings = InheritableSettings<ConfirmationSettings>;
export type SetFormConfirmationSettingsBody = SetInheritableSettingsBody<ConfirmationSettings>;
