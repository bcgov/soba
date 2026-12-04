-- Add submission URL sharing and content hiding settings to confirmation settings tables

-- Add columns to workspace_confirmation_setting
ALTER TABLE soba.workspace_confirmation_setting
ADD COLUMN allow_submission_url_sharing BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN hide_submission_content_on_success BOOLEAN NOT NULL DEFAULT false;

-- Add columns to form_confirmation_setting  
ALTER TABLE soba.form_confirmation_setting
ADD COLUMN allow_submission_url_sharing BOOLEAN,
ADD COLUMN hide_submission_content_on_success BOOLEAN;

-- Add feature flags for the new settings
INSERT INTO soba.feature ("code","name","description","version","status","availability","created_by","updated_by") VALUES
	('submission-url-sharing','Submission URL sharing','Allowing or disabling public URL sharing of submissions',NULL,'enabled','fixed','SOBA System (migration)','SOBA System (migration)'),
	('hide-submission-content-on-success','Hide submission content on success','Choosing whether to hide submission answers on the confirmation screen',NULL,'enabled','fixed','SOBA System (migration)','SOBA System (migration)')
ON CONFLICT DO NOTHING;
