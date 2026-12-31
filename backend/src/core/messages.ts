/** Shared user-facing messages, kept in one place so API docs and services can't drift. */
export const FORM_NAME_TAKEN = 'A form with this name already exists';
export const FORM_ID_TAKEN = 'Form id already in use';
export const FORM_VERSION_ID_TAKEN = 'Form version id already in use';
export const SOURCE_VERSION_HAS_NO_SCHEMA = 'The version to copy has no schema';
export const ONLY_DRAFT_VERSIONS_DELETABLE = 'Only draft versions can be deleted';
export const WORKSPACE_NAME_TAKEN = 'A workspace with this name already exists';
export const WORKSPACE_CREATE_FORBIDDEN =
  'Only users authenticated through a BC Government identity provider can create workspaces';
export const WORKSPACE_MANAGE_FORBIDDEN =
  'Only workspace owners or admins can manage this workspace';
export const GROUP_NAME_TAKEN = 'A group with this name already exists';
export const GROUP_NOT_FOUND = 'Group not found';
export const MEMBERSHIP_NOT_ACTIVE = 'Membership is not an active member of the workspace';
export const MEMBER_IN_GROUP = 'Member already in group';
export const ROLE_NAME_TAKEN = 'A role with this name already exists';
export const ROLE_IN_USE = 'This role is still assigned to a group';
export const ROLE_NOT_FOUND = 'Role not found';
export const FIXED_ROLE_READ_ONLY = 'Fixed roles cannot be changed';
export const MEMBER_EXISTS = 'This person already has access to the workspace';
export const MEMBER_INACTIVE =
  'This person was removed from the workspace. A workspace owner or admin must restore their workspace access first.';
export const MEMBER_NOT_FOUND = 'Member not found';
export const USER_NOT_ADDABLE = 'User not found, not active, or without a sign-in identity';
export const MEMBER_PROTECTED = 'You cannot change your own role or remove yourself';
export const LAST_FORM_ADMIN = 'Form administrators must keep at least one member';
export const WORKSPACE_MANAGE_DENIED = 'Workspace management requires an owner or admin role';
export const OWNER_ROLE_DENIED = 'Only a workspace owner can make, change or remove an owner';
export const LAST_OWNER = 'The workspace must keep at least one owner';
export const FORM_ADMIN_REQUIRED =
  'The form must keep at least one form administrator who has signed in';
export const GUARDED_GROUP_DENIED =
  'Only a form administrator can change who is in a group that grants every permission or team_update';
export const UPLOAD_CLOSED = 'Submission is not accepting file uploads';
export const FORM_NOT_ACCEPTING_SUBMISSIONS = 'Form is not accepting submissions';
export const LENGTH_REQUIRED = 'Content-Length is required';
