import {
  CONFIRMATION_SETTINGS,
  ConfirmationSettingsSchema,
  SetFormConfirmationSettingsBodySchema,
  WorkspaceConfirmationSettingsSchema,
} from '../../../src/schemas/formSettings';

const ALL = {
  allowSubmitterEmailCopy: true,
  showConfirmationId: true,
  showSubmissionAnswers: true,
  allowSubmitterPrint: true,
  allowSubmissionUrlSharing: true,
};

describe('confirmation settings', () => {
  it('accepts the full settings object', () => {
    expect(WorkspaceConfirmationSettingsSchema.safeParse({ values: ALL, version: 1 }).success).toBe(
      true,
    );
  });

  // A save sends every setting, so a missing or mistyped flag is refused rather than defaulted.
  it.each([
    ['no flags', {}],
    ['a missing flag', { allowSubmitterEmailCopy: true }],
    ['a non-boolean flag', { ...ALL, showConfirmationId: 'yes' }],
  ])('rejects %s', (_label, body) => {
    expect(ConfirmationSettingsSchema.safeParse(body).success).toBe(false);
    expect(
      SetFormConfirmationSettingsBodySchema.safeParse({ inherit: false, values: body, version: 1 })
        .success,
    ).toBe(false);
  });

  it('saves a form as inheriting or with its own settings', () => {
    expect(
      SetFormConfirmationSettingsBodySchema.safeParse({ inherit: true, version: 1 }).success,
    ).toBe(true);
    expect(
      SetFormConfirmationSettingsBodySchema.safeParse({ inherit: false, values: ALL, version: 1 })
        .success,
    ).toBe(true);
  });

  it('names a feature for every setting in the schema', () => {
    expect([...CONFIRMATION_SETTINGS].sort()).toEqual(
      Object.keys(ConfirmationSettingsSchema.shape).sort(),
    );
  });
});
