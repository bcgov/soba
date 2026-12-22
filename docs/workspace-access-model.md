# Workspace access model

How access works for **internal workspaces** — the ones created inside SOBA (`kind = 'team'`, via
`POST /workspaces`). Enterprise/CSTAR tenant workspaces are provisioned differently; see
[CSTAR tenants](#cstar-tenants) at the end.

Two separate things control access:

- **Workspace management** — can you administer the workspace itself (rename it, manage members and
  groups)? This is a single coarse role on your membership.
- **Form access (RBAC)** — what can you do with the forms in the workspace? This comes from group
  membership → roles → permissions.

They don't overlap: being a workspace admin grants no form permissions, and vice versa. Submit mode
adds a third control per submission, who takes part in it; see
[Submission participants](#submission-participants).

> **Current status.** The design form routes (`api/forms/route.ts`), the staff submission routes
> (`api/submissions/route.ts`), staff print (`features/document-generation/designRoute.ts`) and
> staff file download (`features/files/designRoute.ts`) are gated by `requireFormPermissions`,
> except schema normalize (no workspace), and check the caller's permissions on the form in
> question (see
> [Resolving a user's permissions](#resolving-a-users-permissions)). Creating a form requires
> `form_create` and `design_create`; `form_admin` satisfies that through `*`, and a workspace's own
> role can hold both. Creating a design on an existing form requires `design_create` and
> `design_update` (`form_designer`), since the create writes the design's schema. The submit routes
> decide with the submitter rules in `@soba/lib`; the file and submit document generation routes
> make the same read and decide by the same rules (see
> [Submission participants](#submission-participants)); rendering a document also needs
> `document_template_read`. The template routes (`features/templates/route.ts`) are gated by
> `requireFormPermissions`: `form_read` and `document_template_read` to list and download,
> `document_template_create` to upload, replace and rename, `document_template_delete` to delete. Of
> the seeded roles only `form_admin` (via `*`) holds any of these sets. A draft created from an
> existing version gets that version's templates under the draft's own permissions, without
> `document_template_create`. Reading and managing groups and members is gated by workspace role
> (`requireWorkspacePeopleRead`, `requireWorkspaceManage` in `middleware/requireWorkspaceRole.ts`),
> not by RBAC.

```
                        User in a workspace
                                 |
       workspace_membership.role |  group membership
            +--------------------+--------------------+
            |                                         |
            v                                         v
   +--------------------+                 +----------------------------+
   | Workspace mgmt     |    no overlap   | Form access (RBAC)         |
   | rename, members,   | <----- X -----> | read/edit/publish forms,   |
   | groups             |                 | submissions                |
   +--------------------+                 +----------------------------+
```

## Workspace management

`workspace_membership` is the roster: one row per (user, workspace) with a coarse `role` of `owner`,
`admin`, `member`, or `viewer`. `owner`/`admin` may administer the workspace, checked with
`isWorkspaceManageRole(role)` straight off the membership row (e.g. `updateWorkspace` in
`workspaceRepo.ts`). `owner`, `admin` and `member` may read the workspace's groups and members
(`isWorkspacePeopleReadRole`); a `viewer` may not, but lists the workspace and reads its settings.
The predicates are in `@soba/lib` (`permissions/workspaceRoles.ts`), shared by the backend and the
frontend. Owners and admins also see, re-run and stop the workspace's jobs (`/workspaces/:id/jobs`).

Workspace resolution reads the role from the membership on every request (`findActorMembership` in
`membershipRepo.ts`); nothing caches it, so a role change applies to the caller's next request.
Submit-surface contexts carry `role: null` for a caller with no membership, and for every caller of
open, save, submit and file upload; neither workspace role guard accepts it.

That role is the only source of workspace-management authority. It's never read for form permissions.

### Assigning workspace roles

The workspace's Workspace Permissions tab lists every member with their role, adds people with a
role of `owner`, `admin` or `viewer` in no group, changes a member's role and removes members. Its
Form Permissions tab puts members in groups; a person added there joins as a `viewer`. Both use the
members API, every route behind `requireWorkspaceManage`. `member` stays on rows that hold it but is
never given.

| method   | path                                           | effect                                                                                                        |
| -------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/workspaces/:id/members`                      | list active members: those in a group (`include=grouped`, the default) or all (`include=all`); `q`, `userIds` |
| `GET`    | `/workspaces/:id/members/:membershipId`        | read one active member with their role and groups                                                             |
| `POST`   | `/workspaces/:id/members`                      | add a user with `role` (`viewer` when left out) in `groupIds` (none if left out)                              |
| `PUT`    | `/workspaces/:id/members/:membershipId/groups` | replace the member's groups; `[]` takes them out of every group                                               |
| `PUT`    | `/workspaces/:id/members/:membershipId/role`   | give the member `role`, keeping their groups                                                                  |
| `DELETE` | `/workspaces/:id/members/:membershipId`        | remove the member: out of every group and form override, membership inactive                                  |

Both tabs' Add Person forms first read which of the people picked are already members
(`GET /workspaces/:id/members?include=all&userIds=`, comma-separated). One person picked who is a
member is edited instead: Workspace Permissions changes their role, Form Permissions replaces their
groups. Picked with others, a member keeps their role on Workspace Permissions, and on Form
Permissions gets the groups checked added to their own. `POST` still refuses an active member (409
`member_exists`), which the forms only meet when someone else adds the person in between.

Who may give a role or remove a member is one rule in `@soba/lib` (`changeWorkspaceRoleStatusOf`,
`removeWorkspaceMemberStatusOf`, `assignableWorkspaceRolesFor`), checked in this order:

| the caller                     | refused with                  |
| ------------------------------ | ----------------------------- |
| is not an owner or admin       | 403 `workspace_manage_denied` |
| acts on themselves             | 409 `member_protected`        |
| is an admin acting on an owner | 403 `owner_role_denied`       |
| is an admin giving `owner`     | 403 `owner_role_denied`       |

Anything else is allowed, and giving someone the role they hold writes nothing. The repo also refuses
to leave the workspace with no active owner (409 `last_owner`). Since no one acts on themselves, an
owner acting on another owner always leaves one, so this only guards the data.

Roles and groups are separate: a role gives nothing on forms and a group gives nothing in the
workspace. Giving or taking a role leaves the member's groups as they are, and an owner leaves Form
administrators, in the workspace or on one form, like anyone else. Only creating a workspace sets one
from the other, putting its creator in Form administrators (see [The special groups](#the-special-groups)).

A write that gives a role or removes a member takes its locks in this order, skipping those it does
not need: the `workspace` row (`for no key update`, `lockWorkspaceOwners`), the user (`for share`,
adds only), the membership (`for update`), then the Form administrators group row
(`for no key update`, `lockFormAdmins`). `no key update` leaves inserts that reference the row free.
The caller's role is read again after the workspace lock, so two owners changing each other at once
run one after the other, and the second is refused. Other workspace writes, such as replacing a
member's groups or a group's members, check the caller's role only when the request arrives: a
manager whose role is taken while such a request is in flight can still finish it.

### Managing groups and members

Groups, their roles, and their members are managed through the group APIs. Writes are gated by
`requireWorkspaceManage` (owner/admin, via `req.coreContext.role`) and the list by
`requireWorkspacePeopleRead` (owner, admin, member):

| method   | path                                                | effect                                                 |
| -------- | --------------------------------------------------- | ------------------------------------------------------ |
| `GET`    | `/workspaces/:id/groups`                            | list active groups with their roles and `user` members |
| `POST`   | `/workspaces/:id/groups`                            | create a group carrying `roleCodes`                    |
| `PATCH`  | `/workspaces/:id/groups/:groupId`                   | rename / re-describe a group                           |
| `DELETE` | `/workspaces/:id/groups/:groupId`                   | soft-delete a group                                    |
| `PUT`    | `/workspaces/:id/groups/:groupId/roles`             | replace a group's role set                             |
| `POST`   | `/workspaces/:id/groups/:groupId/members`           | add a workspace member (by `membershipId`)             |
| `DELETE` | `/workspaces/:id/groups/:groupId/members/:memberId` | remove a member by its row id                          |

Group names are unique among **active** groups in a workspace, up to 100 characters. Delete is a
soft-delete: the group and its roles and memberships are set to `inactive` in one transaction, so the
resolver (which only reads active roles/memberships) stops granting through it, and the name frees up
for reuse.

`GET /members?workspaceId=` lists the workspace's members under the same read rule.

Only `user` members are managed here. Per-form overrides are covered in
[Form-level overrides](#form-level-overrides). The repo (`workspaceGroupRepo.ts`) is shared with
workspace bootstrap.

**Protected groups.** The two bootstrap groups carry a hidden `workspace_group.system_code`
(`form_admins`/`form_submitters`) so protections don't depend on the renameable name. Both can be
renamed but not deleted, and their roles can't be changed; _Form administrators_ must always keep at
least one active user member (the last member can't be removed). Attempts return 409. The group DTO
exposes a `system` boolean so the UI can hide those actions.

**Members are people.** Each member is `{id, kind:'user', membershipId, userId, displayLabel}`, added
via `POST /workspaces/:id/groups/:groupId/members` with `{kind:'user', membershipId}` and removed by
row id. Who outside the workspace may submit is not group membership; it is the
[Form Audience](#form-audience) setting.

### Managing roles

The role APIs use the same gates as the group APIs: `requireWorkspaceManage` for writes and
`requireWorkspacePeopleRead` for reads.

| method   | path                              | effect                                                     |
| -------- | --------------------------------- | ---------------------------------------------------------- |
| `GET`    | `/workspaces/:id/roles`           | the fixed roles and the workspace's own, with permissions  |
| `GET`    | `/workspaces/:id/roles/:roleCode` | one of those roles                                         |
| `POST`   | `/workspaces/:id/roles`           | create a workspace role from `name` and `permissionCodes`  |
| `PATCH`  | `/workspaces/:id/roles/:roleCode` | change the name, the permissions or both, as one write     |
| `DELETE` | `/workspaces/:id/roles/:roleCode` | soft-delete; refused while an active group carries it      |

Any permission except `*` can be assigned. Fixed roles cannot be changed, and another workspace's role
answers 404. Names are unique among a workspace's active roles, up to 100 characters. A permission
change applies at once to everyone in a group carrying the role. Each write adds a `role_audit` row
with the actor, and the role's name and permissions before and after.

## Form access (RBAC)

Form permissions come from **groups**. A workspace has groups, each group carries one or more roles, and
each role grants permissions. Users are members of groups.

```
   workspace
      |
      +-- has --> workspace_group
                     |
                     +-- carries --> workspace_group_role --> role
                     |                                          |
                     |                          grants (role_permission)
                     |                                          v
                     |                                       permission
                     |
                     +-- contains --> workspace_group_membership
                                          |
                                          +  member_kind = user      --> workspace_membership
```

- `workspace_group` — a named group in a workspace.
- `workspace_group_role` — the role(s) a group carries (many-to-many; a group can hold more than one).
- `workspace_group_membership` — who is in a group.
- `role` / `permission` / `role_permission` — the catalog: the roles, the permissions, and the mapping
  between them. A role with `workspace_id` set belongs to that workspace (`source = 'workspace'`).
- `role_audit` - one row per write to a workspace's own role.

### The catalog

Six form roles are seeded (`role` + `role_permission`):

| role                  | permissions                                                                                                              |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `form_admin`          | `*` (everything)                                                                                                         |
| `form_designer`       | `form_read`, `design_create`, `design_update`, `design_delete`                                                           |
| `form_submitter`      | `submission_create`, `document_template_read`                                                                            |
| `submission_reviewer` | `form_read`, `submission_read`, `submission_update`, `submission_delete`, `submission_review`, `submission_print_upload` |
| `submission_approver` | `form_read`, `submission_read`, `submission_review`, `submission_print_upload`                                           |
| `team_manager`        | `form_read`, `team_update`                                                                                               |

`*` is a wildcard: a role holding it satisfies any permission check. Only `form_admin` has it, so adding
new permissions later needs no change to that role.

`form_submitter` holds no `form_read`, so someone who can only submit has no design access.

`form_create` is on no seeded role. `form_admin` matches it through `*`, and a workspace's own role can
hold it. `form_designer` can create a new design on an existing form (`design_create` and
`design_update`).

A workspace can also define its own roles: a name and any permissions but `*`. Such a role holds exactly
what it lists, so a new permission or a change to a seeded role does not reach it.

`submission_print_upload`, with `submission_read`, lets staff print a submission with a template
uploaded for that print only.

The permission codes are: `form_create/read/update/delete`, `design_create/update/delete`,
`submission_create/read/update/delete/review/print_upload`, `team_update`,
`document_template_create/read/delete`. Forms, their designs and schemas are read with `form_read`;
there is no separate read permission for designs or for a form's team.

### Group membership is "who", not "what"

A `workspace_group_membership` row records _which_ people are in a group, never their role. The role
lives on the group (`workspace_group_role`). A member is `member_kind = user`, referencing a
`workspace_membership_id`. The table also allows `idp` and `idp_group` kinds, which nothing writes or
reads.

`user` members are resolved for form permissions by `resolveFormPermissions` (one form) and
`resolveWorkspacePermissions` (the workspace) in `formAccessRepo.ts`.

### The special groups

Creating a workspace bootstraps two form groups (`bootstrapWorkspaceOwner` in `workspaceRepo.ts`):

| group               | role             | members on create     |
| ------------------- | ---------------- | --------------------- |
| Form administrators | `form_admin`     | the workspace creator |
| Form submitters     | `form_submitter` | none                  |

So the creator can do everything with the workspace's forms. No one else is put in a group by their
workspace role. Form submitters holds the people given the submit role.

### Form-level overrides

A form can change a workspace group's members for itself: put someone in the group on that form, or
take one of the group's workspace members out of it there. A new form changes nothing, so it has
every workspace group as it is, and a change to a workspace group reaches every form; on a form that
changed the group, it reaches everyone the form did not add or take out.

- `form_group_override` - one active row per (form, group) the form changes.
- `form_group_override_member` - the override's members, with the same `member_kind` references and
  constraints as `workspace_group_membership`, and an `effect`: `add` puts the member in the group on
  the form, `remove` takes a workspace member of the group out of it there.

Roles stay on the workspace group. An override left with no members is set `inactive`.
`effectiveGroups` in `formAccessRepo.ts` resolves, per form, the groups a user is an effective
member of: the workspace group's members less the form's `remove` rows, plus its `add` rows.

The form's **Permissions** tab writes them through `/design/forms/:id/permissions`, gated by
`requireFormPermissions(['team_update'])`: a team manager sees and changes it, and so does a form
administrator through `*`. A workspace role gives no access to it:

| method  | path                                                 | effect                                                                                           |
| ------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `GET`   | `/design/forms/:id/permissions`                      | the people with a place in a group on the form, each group with its source                       |
| `GET`   | `/design/forms/:id/permissions/groups`               | the workspace's active groups to choose from, each `changeable` or not for the caller            |
| `GET`   | `/design/forms/:id/permissions/:membershipId`        | one person and their groups on the form                                                          |
| `POST`  | `/design/forms/:id/permissions`                      | put a user in `groupIds` on the form, keeping the groups they have there                         |
| `PATCH` | `/design/forms/:id/permissions/:membershipId/groups` | add or remove groups for the person on the form; unlisted groups are left as they are            |

Each group in a row has a `source`: `workspace` (the workspace group has them), `added` (the form
added them) or `removed` (the workspace group has them and the form took them out). The list's `q`
matches the person's name or email, a group name, or a permission code or role name of a group they
are in on the form; a group holding `*` matches any permission. A user added who has no workspace
membership joins the workspace as a `viewer` in no workspace group, so they hold nothing on its
other forms. Adding a user whose workspace membership is `inactive` is refused with 409
`member_inactive`, so the tab cannot undo a workspace manager's removal. The writes only
add or remove `form_group_override_member` rows; they never change a workspace group.

A group whose roles grant `*` or `team_update` is guarded (`GuardedGroupPermissions` in lib): only a
caller holding `*` on the form puts people in it or takes them out, so a team manager cannot make
themselves or anyone else a form administrator or team manager. The writes refuse anyone else with
403 `guarded_group_denied`. They check what each group named in the request grants, not its name, so
a workspace's own roles count, and they refuse a guarded group even when the person's place in it
would not change. The groups list marks a guarded group `changeable: false` for such a caller, and
the tab disables it with a note saying why.

A form-level removal that leaves a form without an active member who holds `*` on it and has signed
in at least once is refused with 409 `form_admin_required` (a form that had no such member before the
write is not held to it). A workspace role protects no one here: anyone with the tab can take an
owner out of a group on that form, and only a form administrator can take them out of, or put them
back in, a guarded group such as Form administrators.

Workspace-level writes (changing a member's groups, removing a group member, removing a member from
the workspace) check only that Form administrators keeps a member (`last_form_admin`), never
`form_admin_required`, so a form's overrides never block them. They can leave a form with no form
administrator: when a form has taken one administrator out of Form administrators, the workspace
taking out the other leaves that form with none. Any owner or admin puts it right by adding someone
the form has not taken out to Form administrators.

Removing a member from the workspace (`removeWorkspaceAccess`) deactivates all of their
`form_group_override_member` rows, so a later re-add starts with no form overrides. Editing a
member's workspace groups leaves existing form-level `add` and `remove` rows intact: a form-level
`remove` still applies if the member leaves the workspace group and is later re-added to it, and a
form-level `add` remains effective if the member is later removed from the workspace group.

The submit surface reads overrides: `hasFormSubmitAccess({workspaceId, formId}, ...)` reads the
form's facts with `findSubmitterFormFacts` in `submitterFormRepo.ts`, whose permissions follow the
caller's effective `user` memberships by the same rule, and decides with `formAccessAllows` from
`@soba/lib`, which also checks the form's [audience](#form-audience). Submit mode uses it to open a
submission, alongside participation to save, submit, upload and delete a file on an in-progress
submission, and on its own (`submission_update`) to delete a file on a submitted submission. Design
routes and lists read overrides by the same rule; see
[Resolving a user's permissions](#resolving-a-users-permissions).

### Form Audience

Who outside the workspace may submit is a shared settings group (see [Form settings](form-settings.md)):

- `workspace_audience_setting` - one row per workspace, created with it: `mode` and `idps`.
- `form_audience_setting` - one row per form, created with it: `inherit`, and the form's own `mode`
  and `idps` while it does not inherit.

| mode        | admits                                                                    |
| ----------- | ------------------------------------------------------------------------- |
| `public`    | everyone, including anonymous callers                                     |
| `protected` | callers signed in through one of `idps`, which are active login providers |
| `members`   | no one beyond role holders                                                |

An audience conveys only `submission_create` and `document_template_read` (`isAudiencePermission` in
`@soba/lib`); every other permission needs a role.

A form that inherits uses its workspace's audience, read when asked, so a workspace change reaches it
with nothing copied. A form may be more open than its workspace. Anyone a group gives
`submission_create` can submit whatever the audience. A new workspace is `protected` by
`DEFAULT_SUBMITTER_PROVIDER` (`azureidir` when unset) when that is an active login provider, otherwise
`members`. Anonymous callers carry the `public` pseudo provider (`is_login_provider = false`), which
no audience lists.

| method        | path                                                 | effect                                                                                                                                                       |
| ------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET` / `PUT` | `/workspaces/:id/settings/audience`                  | reads and saves `{values: {mode, idps}, version}`; any member reads, owner/admin writes                                                                      |
| `GET`         | `/workspaces/:id/settings/audience/inheriting-forms` | `{count}` of live forms that use the workspace's audience; any member                                                                                        |
| `GET` / `PUT` | `/design/forms/:id/settings/audience`                | reads `{inherit, own, workspace, effective, version}`; saves `{inherit: true, version}` or `{inherit: false, values, version}` (`form_read` / `form_update`) |

A save names the `version` it read; a save from an older one gets a 409 and changes nothing. A new
form can start with its own audience from `settings.audience` in the create body.

The submit-side facts query (`findSubmitterFormFacts` in `submitterFormRepo.ts`) reads the form's
effective audience and drafts setting the same way.
Drafts are not offered on a public audience.

### Resolving a user's permissions

`formAccessRepo.ts` has two resolvers. Each returns the permission codes a user holds through the
active roles of the active groups they are an active `user` member of; a set containing `*` grants
everything. A deleted role, or one another workspace owns, grants nothing even if a group carries it.

- `resolveFormPermissions(actorId, workspaceId, formId)` - on one form, with its overrides applied
  (`permissionsByForm` over `effectiveGroups`).
- `resolveWorkspacePermissions(actorId, workspaceId)` - across the workspace, without overrides.

```
   actorId + workspaceId (+ formId)
        |
        v
   workspace_group_membership     (member_kind = user, active; on a form, a group the form
        |                          overrides takes its form_group_override_member rows instead)
        v
   workspace_group_role
        |
        v
   role_permission
        |
        v
   permission set                 (may contain '*')
```

`requireFormPermissions(required)` checks the form in `req.coreContext.formId` when there is one and
the workspace otherwise (creating a form), and answers 403 when a code is missing.
`workspaceFromResource` sets `formId` for a form or anything under one (version, submission,
template), and `workspaceListScope` sets it for a list anchored by a form, version or submission.
`hasAllPermissions(perms, required)` from `@soba/lib` does the check and treats `*` as a match for
anything.

A design list that names no form is filtered, not refused. Anchored by a workspace, it needs
membership (403 otherwise); with no anchor, it covers every workspace the caller is an active member
of. `resolveFormAccessGrant` first reads the workspaces whose permissions hold the codes, the forms
there with an active override, and which of those hold the codes on their own. The list repos then
keep only the rows that grant allows (`permittedFormsWhere`): a form without an active override is
allowed by its workspace, and an overridden form only by its own permissions. Page and total share
the grant, and a list repo called without one returns nothing. A list anchored by a form, version or
submission is checked on that form and gets a grant for that form alone.

A record counts as deleted when it, its form or its form version is deleted (`liveRows.ts`). Lists
leave deleted records out, and looking one up by id returns 404, in design and submit mode alike,
before any permission check.

`GET /design/forms/:id` returns the caller's codes on that form as `permissions` (a sorted array,
`['*']` for admins) so the UI can gate actions.

## Submission participants

Once a submission exists, reading it in submit mode needs an active grant on it, and changing it
needs a form permission. `submission_participant` holds one row per grant: `user_id`, `role` (`owner`
or `collaborator`), `status` (`active` or `inactive`), `granted_by`, and `revoked_by`/`revoked_at`. A
grant is revoked, never deleted, so the rows are the access history. Opening a submission makes the
opener its owner. The shared public user owns anonymous submissions. Its grant permits access while
the submission is in progress, but the id alone does not grant access after submission. A completed
anonymous submission needs a valid `X-Submission-Token`, or URL sharing enabled by both the form's
`allowSubmissionUrlSharing` setting and the `confirmation-screen` feature. A signed-in caller with
an active grant may still read their own submission without a token; form ownership alone is not a
submission grant. A supplied invalid or expired token returns 404 rather than falling back to
grant-based or shared access. File downloads still require a signed-in caller with a read grant.

The rules are pure functions in `@soba/lib` (`permissions/submitterSubmission.ts`), and the browser
runs the same functions. A submit route on one submission reads it once with
`findSubmitterSubmission` (the submission, the caller's active grant and its form's facts), then
one guard decides; open reads its form once with `findLiveSubmitterForm`. File uploads, file
reads and deletes, and document generation make the same read and decide by the same rules;
`services/submitterAccess.ts` maps each operation to its rule:

| operation                                | needs                                                                                                                |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `open`                                   | `submission_create` on the form (`hasFormSubmitAccess`)                                                              |
| `read`: confirmation, data, schema, fill | before submission, an active grant; after submission, an identified participant, or an anonymous submission's valid token or enabled URL sharing; answers/schema/fill additionally need `showSubmissionAnswers` except for an identified participant reading without a token |
| `download`: a file                       | a signed-in caller with an active grant                                                                              |
| `write`: save, submit                    | an active grant and `submission_create` on the form; an anonymous caller writes only while opened, draft or revising |
| `upload`: a file                         | `write`, on an opened or draft submission                                                                            |
| `deleteFile`                             | `write` on an opened or draft submission; once submitted, `submission_update` on the form                            |
| `render`: print, template list           | before submission, an active grant and `document_template_read`; after submission, the submitted read access above and `document_template_read`, plus `allowSubmitterPrint` except for an identified participant reading without a token; independent of `showSubmissionAnswers` |
| `delete`: the caller's own submission    | a signed-in caller with an active owner grant                                                                        |

Owners and collaborators have the same access, except that only an owner deletes. A submitter
deletes only an opened or draft submission; a submitted one is a 409. `@soba/lib` holds those states
and the rules the routes decide with; My Submissions applies them to each row and the form facts
read with it (`canContinueSubmission`, `canDeleteOwnSubmission`), so a row offers Continue only when
the caller can still write it and Delete only when they can delete it. The public user's ownership
grants no delete or file download, because every anonymous caller shares it. Design routes do not
use these rules; staff read, delete and print submissions through form permissions. Staff download a
submission's files through `/design/submissions/:id/files/:fileId` with `submission_read`, and a
package of a submission through `/design/submissions/:id/packages/:jobId/file` with
`submission_read`, while the `post-submission-email-package` feature is available for the form.
Staff print through `/design/submissions/:id/{templates,print}` with `submission_read`, and with a
template uploaded for that print through `/design/print-upload/:id` with `submission_print_upload`
as well.

A repeated write gets its recorded answer before these rules run, so a retry keeps its answer after
the form's settings change or the submission closes. A save or submit whose revision id the caller
already recorded on the submission answers where it landed, given an active grant; the same id from
another actor or event is a 409. An anonymous write with a new revision id to a non-editable
submission is refused with 409 (`submission_closed`); a signed-in caller's late write may still be
kept as pending. An open of an id the caller already owns, on the same form, answers that
submission. For a completed submission, a repeated open first checks submitted read access,
including any supplied `X-Submission-Token`; the public user's owner grant alone cannot reopen it.

`GET /submit/submissions/mine` lists the draft and submitted submissions the caller holds an active
grant on, across every workspace, with the caller's role on each. Submissions on a deleted form or
form version are left out. Anonymous callers get a 401, since the public user's grants are shared.

`GET /submit/forms/mine` lists the forms the caller holds a submit role on, plus the forms of the
submissions `GET /submit/submissions/mine` returns, across every workspace. A submit role is one holding
`submission_create` itself. It resolves like any form permission, so a form's active override of a
group replaces that group's workspace members. `*` does not count, so form administrators find their
forms in design mode, and audience alone lists nothing. A role form needs a published version; a form
reached through a submission is listed without one. Each row carries the facts the access rules
read: the caller's permission codes on the form, its effective audience, its effective drafts
setting and its published version. The rules are pure functions in `@soba/lib`
(`formAccessAllows`, `canStartSubmission`, `canSaveSubmissionDraft`, `draftSaveStatusOf`). The
browser works out Start from a row, and `hasFormSubmitAccess` and `getDraftSaveStatus` decide from
the same facts, read for one form by `findSubmitterFormFacts`. `GET /submit/workspaces/mine` lists
those forms' workspaces, for a filter. Both need a signed-in caller.

## What a new workspace looks like

Creating a workspace writes, in one transaction:

- 1 `workspace` (`kind = 'team'`)
- 1 `workspace_membership` for the creator (`role = 'owner'`)
- 2 `workspace_group` — "Form administrators", "Form submitters"
- 2 `workspace_group_role` — those groups' `form_admin` / `form_submitter` roles
- 1 `workspace_group_membership` - the creator in "Form administrators"
- 1 row per shared settings group, such as `workspace_audience_setting`

## CSTAR tenants

Everything above is internal workspaces. Enterprise/CSTAR tenant workspaces (`kind = 'enterprise'`) are
meant to be provisioned from the CSTAR Tenant Management System and synced in — groups and role assignments
come from there. They land in the same `workspace` / `workspace_group` / `workspace_membership` tables, so
don't assume a row was created locally.

The `enterprise-cstar` resolver plugin and `enterprise_binding` repo were removed in 2026-07 (dormant:
`resolve()` was never called, workspace context is resolved per-route by `workspaceContext` now). The
binding/sync tables are kept for a future sync and are currently empty: `enterprise_workspace_binding`,
`enterprise_group_binding`, `enterprise_membership_binding`, `enterprise_sync_cursor`, `enterprise_sync_log`.

Notes for whoever builds the sync (checked against the CSTAR codebase):

- Pull only — no webhooks or events. A poller on our side fetches and reconciles.
- No `updated_since` or cursor params. Watermark client-side on each entity's `updatedDateTime` +
  `isDeleted`, stashed in `enterprise_sync_cursor.cursor_value`.
- CSTAR is group-centric: roles go Role → Group → User (`GroupSharedServiceRole`). Bind CSTAR `Group.id` to
  `workspace_group_id`; our group→role catalog does the rest.
- Identity: `provider_identity_subject` = CSTAR `SSOUser.ssoUserId`, `provider_identity_type` = `idpType`
  (`idir` / `bceidbusiness` / `azureidir`; no Basic BCeID).
- Auth to CSTAR as a registered shared service (JWT audience = our `clientIdentifier`).
- Nothing maps CSTAR `SharedServiceRole` → our role yet. Check whether group binding covers it or add a table.
