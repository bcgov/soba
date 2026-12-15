-- Add columns to workspace_confirmation_setting
ALTER TABLE soba.workspace_confirmation_setting
ADD COLUMN show_submission_answers BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN allow_submitter_print BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN allow_submission_url_sharing BOOLEAN NOT NULL DEFAULT false;


-- Add nullable columns to form_confirmation_setting
ALTER TABLE soba.form_confirmation_setting
ADD COLUMN show_submission_answers BOOLEAN,
ADD COLUMN allow_submitter_print BOOLEAN,
ADD COLUMN allow_submission_url_sharing BOOLEAN;


-- Backfill existing forms that use their own confirmation settings
UPDATE soba.form_confirmation_setting
SET show_submission_answers = true,
    allow_submitter_print = true,
    allow_submission_url_sharing = false
WHERE NOT "inherit";


-- Update the CHECK constraint to include all five columns
ALTER TABLE soba.form_confirmation_setting
DROP CONSTRAINT form_confirmation_setting_inherit_check;


ALTER TABLE soba.form_confirmation_setting
ADD CONSTRAINT form_confirmation_setting_inherit_check CHECK (
  (
    "inherit"
    AND "allow_submitter_email_copy" IS NULL
    AND "show_confirmation_id" IS NULL
    AND "show_submission_answers" IS NULL
    AND "allow_submitter_print" IS NULL
    AND "allow_submission_url_sharing" IS NULL
  )
  OR
  (
    NOT "inherit"
    AND "allow_submitter_email_copy" IS NOT NULL
    AND "show_confirmation_id" IS NOT NULL
    AND "show_submission_answers" IS NOT NULL
    AND "allow_submitter_print" IS NOT NULL
    AND "allow_submission_url_sharing" IS NOT NULL
  )
);


-- Remove retired per-setting feature flags
DELETE FROM soba.feature_scope
WHERE "feature_code" IN (
  'confirmation-email-copy',
  'confirmation-id-visibility'
);


DELETE FROM soba.feature
WHERE "code" IN (
  'confirmation-email-copy',
  'confirmation-id-visibility'
);