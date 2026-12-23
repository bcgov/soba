# Form settings

A form's settings live in self-contained groups. Each group owns its table, API, schemas and
Settings tab section. The forms route, controller, service and schema files do not reference them.

To add a group, follow [How to add a form settings group](how-to-add-form-settings.md); this page is
the reference for what the pieces are.

## Backend: `backend/src/features/form-settings/`

| file             | role                                                                                                                                                                                                                               |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `types.ts`       | `FormSettingsModule`: `key`, `weight`, optional `featureCode`, `router()`, `registerOpenApi`, `tables`, `createForForm`, and optional `workspace` (`router()`, `createForWorkspace`)                                               |
| `routes.ts`      | `settingsRoutes(service, bodySchema, scope)`: GET and PUT. A form group needs `form_read` and `form_update`; a workspace level is readable by members and writable by owners and admins. The permission is checked before the body |
| `schema.ts`      | `registerSettingsPaths`: the standard OpenAPI entries for a group at one scope; `inheritableOpenApiSchemas` and `registerInheritableSettingsPaths` for a shared group at both                                                      |
| `router.ts`      | mounts every module at `/design/forms/:id/settings/<key>` and every workspace level at `/workspaces/:id/settings/<key>`, after resolving the form or workspace and checking the module's feature (404 when unavailable)            |
| `create.ts`      | `createFormSettings` and `createWorkspaceSettings`: every group's row for a new form or workspace                                                                                                                                  |
| `inheritable.ts` | `toInheritableSettings`: a form's view of a shared group, from its row and the workspace's values                                                                                                                                  |
| `registry.ts`    | the list of modules, lowest `weight` first                                                                                                                                                                                         |
| `<group>/`       | `repo.ts`, `service.ts`, `openapi.ts`, `index.ts` (the module descriptor), plus any helper other features read the group through                                                                                                   |

Rows: every form has a row in every group. `FormService.create` calls each module's
`createForForm` in the transaction that creates the form, and each group's migration backfills a
row for every live form. The row takes its values from the column defaults, so defaults exist only
in the database. The one exception is a new workspace's audience: protected by the
`DEFAULT_SUBMITTER_PROVIDER` login provider, or members only when that provider is not an active
login provider. A read or save of a missing row is a 404. Other features read a group through its
service.

Versions: every settings row has a `version` that moves on with each save that changes it. A read
returns it and a save names it; a save from an older version gets a 409 and changes nothing, so two
people editing the same settings cannot overwrite each other unseen. A save of the values already
stored writes nothing: the version stays and nothing is audited. On a 409 the section reads the
settings again, drops the edit and says so. Workspace reads and saves are `{ values, version }`; a
new form's `settings` in the create body carries no version.

Audit: every save the API takes that changes a row adds a `settings_audit` row in the same
transaction: the workspace, the form (none for a workspace-level save), the group key, the version
after the save, the actor's id and label, and the fields the save wrote, before and after. A new form
that starts with its own values for a group is audited the same way, with nothing before. Rows are
never changed; only dev-data purge removes them. Internal writes such as dev-data seeding are not
audited.

Shared groups: a group whose values a workspace shares with its forms also declares `workspace`.
The workspace has its own row, created with the workspace by `createTeamWorkspace`. Each form's row
says whether the form inherits the workspace's values or keeps its own. A form that inherits uses
the workspace's values, read when asked, so a workspace change reaches it with nothing copied; going
back to inherit drops the form's own values. A create request may carry `settings`, such as
`{ audience: { inherit: false, values } }`, and the named groups then start with the form's own
values; the rest inherit. The lib helper `inheritableSettingsSchemas` builds a shared group's
schemas: the workspace's `{ values, version }`, the form's view (`inherit`, `own`, `workspace`,
`effective`, `version`), the form's save body (`{ inherit: true, version }` or
`{ inherit: false, values, version }`) and the create choice, which has no version.

A module's `router` is a factory, so importing the registry builds nothing.

Dev-data purge clears every module's `tables` before deleting forms.

The API keys group (`features/credentials`) keeps no row per form or workspace: its router serves a
collection of keys, with the settings permissions from `scopeGates` in `routes.ts`, and dev-data
purge clears its tables itself.

## Frontend: `frontend/src/features/form-settings/`

| file                                                 | role                                                                                                                                                                                                           |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `types.ts`                                           | `FormSettingsSection`: `id`, `weight`, optional `featureCode`, `scoped`, `Drawer`; `WorkspaceSettingsSection`: `id`, `weight`, optional `featureCode` (fixed only), `Drawer`                                   |
| `data/api.ts`, `data/useFormSettings.ts`             | generic read and save of a form's group by key                                                                                                                                                                 |
| `data/useWorkspaceSettings.ts`                       | the same for a workspace's group; a save, or one refused with a 409, drops that group's cached form views. `useFreshWorkspaceSettings` reads the group anew for each caller that mounts, for the create dialog |
| `data/useInheritingFormCount.ts`                     | how many forms use a group's workspace values, read anew for each confirmation before a workspace goes Public                                                                                                  |
| `data/sections.ts`                                   | the tab's sections for a form, and a workspace's, without those whose feature is off                                                                                                                           |
| `registry.ts`                                        | the sections of a form's Settings tab and of a workspace's Form Settings tab, lowest `weight` first                                                                                                            |
| `ui/FormSettingsDrawers.tsx`                         | the accordion section with Save and Cancel; `canSave` holds Save off, which the group sections do until there is an edit                                                                                       |
| `ui/WorkspaceFormSettings.tsx`                       | a workspace's Form Settings tab: an intro, then a drawer for each workspace section                                                                                                                            |
| `ui/InheritCheckbox.tsx`, `ui/useInheritableEdit.ts` | a shared group's "Use the workspace setting" choice, and the edit layered over its loaded view                                                                                                                 |
| `<group>/`                                           | the section components and `index.ts` (the section descriptors; a shared group has a form section and a workspace section)                                                                                     |

Form Settings (10) and Form Profile (20) save through the form update; Form Audience (25),
Submitter Settings (30) and Review Settings (35) use their group endpoints. The audience's login providers come from
`GET /meta/login-providers` through `useLoginProviders`.

A workspace's Form Settings tab holds a section for each shared group but one: Form Audience (10),
Submitter Settings (20) and Review Settings (30). The `confirmation` group's card is on the After
Submission tab instead (below). Only workspace owners and admins reach the page, so the sections
are editable there.

API Keys sits at 40 on a workspace's Form Settings tab and at 50 on a form's Settings tab. It is a
collection of keys rather than one set of values, so its drawers use the credential feature's own
table and add/edit form instead of the settings GET/PUT and the Save/Cancel footer. Both drawers
show only while the `api-keys` feature is on. See [credential issuer](credential-issuer.md).

A section's `weight` orders the Settings tab. A module's `weight` orders mounting. The two are
unrelated, and one group's numbers need not match.

## After Submission tab: `frontend/src/features/post-submission/`

Post-submission actions are set on their own tab, after Settings in the designer and after Form
Settings on the workspace page, with those tabs' permissions. The tab shows where either of its parts
is available: the `post-submission` actions (`data/usePostSubmissionAvailable.ts`) or the
Confirmation Screen card (below), both asked through `data/useAfterSubmissionAvailable.ts`. The tab
waits for both answers, and for the actions, before it lays out its drawers, so the first action
starts open. The features are fixed, so that is everywhere while one is enabled; if one is made
scoped, a form's check names its workspace too, since a workspace grant covers its forms.

| file                               | role                                                                                                                                                                                                                                        |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data/usePostSubmissionActions.ts` | the actions configurable for a form or a workspace, read anew on each mount; a form's list says whether its workspace can set each                                                                                                          |
| `actions/registry.ts`              | the fields for each action, by plugin code; an action not listed shows as a read-only card                                                                                                                                                  |
| `actions/<action>/`                | the action's `Editor` and `View`, its save-time `problem` check and `saved` shape, any `notices` for a scope, and `stepLabels` naming its later steps on the Jobs pages                                                                     |
| `actions/addressList/`             | `addressListAction`, the entry for an action whose options are a list of email addresses under the email action's address rule and limit, built once from the action's own words; the list's own text is under `postSubmission.addressList` |
| `ui/ActionDrawerIntro.tsx`         | the top of each drawer: the action's description, its notices for the workspace or form, and why its settings did not load                                                                                                                  |
| `ui/FormActionDrawer.tsx`          | a form's drawer: inherit or its own values when the workspace can set the action, its own only when not, read-only for an action set for the workspace only                                                                                 |
| `ui/WorkspaceActionDrawer.tsx`     | a workspace's drawer                                                                                                                                                                                                                        |
| `ui/useActionDrawer.ts`            | one save at a time, with the success, conflict and refusal messages, and the state of text in the fields: waiting text counts as a change, invalid text blocks Save                                                                         |

Each action reads and saves under the key `post-submission/<code>` through `useFormSettings` and
`useWorkspaceSettings`, so a workspace save refreshes its forms' views. Its text lives under
`postSubmission` in `en.json` and `fr.json`.

### Confirmation Screen card: `frontend/src/features/confirmation-screen/`

The tab also holds a Confirmation Screen card with five settings:

- `showConfirmationId`: Show the Confirmation ID on the confirmation screen.
- `showSubmissionAnswers`: Allow reading submitted answers and schema on the token-based confirmation screen and shared submission pages, not just displaying them.
- `allowSubmitterEmailCopy`: Allow submitters to request an email containing their Confirmation ID and applicable submission links, but never their answers.
- `allowSubmitterPrint`: Allow printing and reading the template list on token-based confirmation screens and shared submission pages, independently of `showSubmissionAnswers`.
- `allowSubmissionUrlSharing`: Allow anyone with the URL to read a completed anonymous submission without a token while `confirmation-screen` is enabled. It does not expose submissions made by identified users, or grant email-copy or file-download access.

These three settings are enforced by the submit APIs. On the ordinary submission page, an
identified participant reading without a token retains access to their answers and Print regardless
of `showSubmissionAnswers` and `allowSubmitterPrint`. The confirmation screen follows those settings
even for a signed-in participant. Confirmation ID visibility and email-copy availability are
independent of answers and Print; requesting an email copy always needs a valid submission token.
An anonymous submit receives a token on its initial successful response, but a replay does not
issue another token: anonymous callers share the public user, so a replay cannot identify the
original submitter. If that response is lost, the token cannot be recovered through a retry.

The card is not a post-submission action: it is the confirmation settings group, read and saved through `useFormSettings` and `useWorkspaceSettings` like any other.

All five settings are controlled by the single `confirmation-screen` feature flag. The individual `confirmation-id-visibility` and `confirmation-email-copy` feature flags have been removed. The card is available when `confirmation-screen` is enabled, and all five checkboxes are displayed together.

The email copy setting displays a notice when notifications are disabled, since copies are sent only while the `notifications` feature is enabled.

A signed-in requester receives a submission link in their email copy and, on a non-public form, a link to their past submissions. An anonymous requester on a public form receives a submission link only when `allowSubmissionUrlSharing` is enabled. Submission answers are never included in email copies.

The tabs pass the card to `PostSubmissionActions` as an extra drawer, so it shows even when post-submission actions are disabled.

| file                                     | role                                                                                           |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `data/useConfirmationScreenAvailable.ts` | checks whether `confirmation-screen` and `notifications` are available for a workspace or form |
| `ui/ConfirmationSettingControls.tsx`     | renders all five confirmation settings with labels, help text and a notifications-off notice   |
| `ui/FormConfirmationDrawer.tsx`          | a form's drawer: inherit the workspace's settings or set its own                               |
| `ui/WorkspaceConfirmationDrawer.tsx`     | a workspace's drawer, the default for its forms                                                |
| `ui/confirmationDrawers.ts`              | the card as the tab's extra drawer, or none                                                    |

Its text lives under `postSubmission.confirmationScreen`. The send itself is described in
[notifications.md](notifications.md).

## Feature flags

- No flag: omit `featureCode`.
- Part of an existing feature: set `featureCode` to that feature.
- `fixed` feature: the backend returns 404 while it is off; the section follows the deployment's
  feature flags.
- `scoped` feature (granted per workspace or form): the backend checks the form's grant; set
  `scoped: true` so the section asks the server for this form.

## Adding a group

1. Migration `NNNN_form_<group>_setting.sql`: the table (`id`, `workspace_id`, unique `form_id`, typed
   flag columns with `NOT NULL DEFAULT`, `version`, audit columns) and a backfill for existing forms.
2. Drizzle table in `backend/src/core/db/schema/`, exported from the schema index.
3. Lib schemas in `lib/src/schemas/formSettings/<group>.ts`, exported from its index.
4. Backend module folder, added to `form-settings/registry.ts`.
5. Frontend section folder, added to `form-settings/registry.ts`, with text under `form.settings`
   in `en.json` and `fr.json`.

A new flag in an existing group is a migration (`ADD COLUMN ... NOT NULL DEFAULT`), the schema and
lib field, and the section control.
