-- Add submission URL sharing and content hiding settings to confirmation settings tables

-- Add columns to workspace_confirmation_setting
ALTER TABLE soba.workspace_confirmation_setting
ADD COLUMN allow_submission_url_sharing BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN hide_submission_content_on_success BOOLEAN NOT NULL DEFAULT false;

-- Add columns to form_confirmation_setting  
ALTER TABLE soba.form_confirmation_setting
ADD COLUMN allow_submission_url_sharing BOOLEAN,
ADD COLUMN hide_submission_content_on_success BOOLEAN;

-- Update the CHECK constraint to include the new columns
ALTER TABLE soba.form_confirmation_setting
DROP CONSTRAINT form_confirmation_setting_inherit_check;

ALTER TABLE soba.form_confirmation_setting
ADD CONSTRAINT form_confirmation_setting_inherit_check CHECK (
	("inherit" AND "allow_submitter_email_copy" IS NULL AND "show_confirmation_id" IS NULL AND "allow_submission_url_sharing" IS NULL AND "hide_submission_content_on_success" IS NULL)
	OR (NOT "inherit" AND "allow_submitter_email_copy" IS NOT NULL AND "show_confirmation_id" IS NOT NULL AND "allow_submission_url_sharing" IS NOT NULL AND "hide_submission_content_on_success" IS NOT NULL)
);

-- Enable confirmation features and add new submission sharing features
-- Update existing features to enabled
UPDATE soba.feature SET "status" = 'enabled' WHERE "code" IN (
  'confirmation-screen',
  'confirmation-email-copy',
  'confirmation-id-visibility'
);

-- Insert new features
INSERT INTO soba.feature ("code","name","description","version","status","availability","created_by","updated_by") VALUES
	('submission-url-sharing','Submission URL sharing','Allowing or disabling public URL sharing of submissions',NULL,'enabled','fixed','SOBA System (migration)','SOBA System (migration)'),
	('hide-submission-content-on-success','Hide submission content on success','Choosing whether to hide submission answers on the confirmation screen',NULL,'enabled','fixed','SOBA System (migration)','SOBA System (migration)')
ON CONFLICT DO NOTHING;
