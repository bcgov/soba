-- Add submission URL sharing and content hiding settings to confirmation settings tables

-- Add columns to workspace_confirmation_setting
ALTER TABLE soba.workspace_confirmation_setting
ADD COLUMN allow_submission_url_sharing BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN hide_submission_content_on_success BOOLEAN NOT NULL DEFAULT false;

-- Add columns to form_confirmation_setting  
ALTER TABLE soba.form_confirmation_setting
ADD COLUMN allow_submission_url_sharing BOOLEAN,
ADD COLUMN hide_submission_content_on_success BOOLEAN;
