# Files

Files are stored through storage profiles and recorded in `soba.file`. Each feature that owns files
links to them from its own table: attachments through `submission_file`, document templates through
`document_template`.

## Storage plugins

Each plugin in `backend/src/plugins/storage-*` exports a `storagePluginDefinition` whose adapter
implements `StorageEngineAdapter` (`backend/src/core/integrations/storage-engine/`).

| plugin           | bytes                                                              | ref                 |
| ---------------- | ------------------------------------------------------------------ | ------------------- |
| `storage-memory` | in the memory of the replica that took the upload, lost on restart | `memory:<id>`       |
| `storage-local`  | on the filesystem under `BASE_PATH` (default `./data/storage`)     | `local:<path>`      |
| `storage-s3`     | in an S3-compatible bucket                                         | `s3:<bucket>:<key>` |

`storage-local` and `storage-s3` store bytes at `<prefix>/<workspace id>/<uuidv7>`, under
`BASE_PATH` or the profile's `PREFIX`. The prefix is the owning feature's. The uploaded name is kept
only in `soba.file.filename`.

`storage-local` reads and deletes only inside `BASE_PATH`; `storage-s3` only in its bucket and under
its `PREFIX`. A ref outside them reads as missing.

## Profiles

A profile is a named backend with its own settings. `STORAGE_PROFILES` lists the profile names. Each
needs `STORAGE_PROFILE_<NAME>_BACKEND` (a plugin code) and reads its settings from
`STORAGE_PROFILE_<NAME>_<KEY>`.

| key                        | plugin        | value                                                                     |
| -------------------------- | ------------- | ------------------------------------------------------------------------- |
| `BASE_PATH`                | storage-local | directory, default `./data/storage`                                       |
| `ENDPOINT`                 | storage-s3    | URL or host; a URL sets SSL from its scheme, and the port when it has one |
| `PORT`                     | storage-s3    | default `443` (https URL), `80` (http URL) or `9000` (host)               |
| `USE_SSL`                  | storage-s3    | host only; default `false`                                                |
| `ACCESS_KEY`, `SECRET_KEY` | storage-s3    | required                                                                  |
| `BUCKET_NAME`              | storage-s3    | required (or `BUCKET`)                                                    |
| `PREFIX`                   | storage-s3    | optional; lowercase words joined by dashes, in slash-separated segments   |
| `TIMEOUT_MS`               | storage-s3    | see below                                                                 |

A `storage-s3` request fails once it sends or receives nothing for `TIMEOUT_MS`, from connecting to
the end of its response; it is not a total deadline. It defaults to `HTTP_OUTBOUND_TIMEOUT_MS`, else
half of `HTTP_ROUTE_TIMEOUT_MS` (30 s at its default), and may not exceed `HTTP_ROUTE_TIMEOUT_MS`.
A download's timeout ends once its response starts, so a slow reader does not fail it, and nor does
a stall in the middle of its body. A timed-out request is logged at warn with its operation (upload,
download, delete or readiness), never its key.

An empty `STORAGE_PROFILES` gives a single `default` profile on `storage-memory` when `NODE_ENV` is
`development`, and is an error otherwise. `/api/v1/health/ready` reports each profile but never
fails on one.

`soba.file` records the profile and ref each file was stored with; reads go through that profile.
Renaming a profile, or changing its backend, `BASE_PATH`, bucket or `PREFIX`, after files are stored
leaves them unreadable until they are moved.

Each feature chooses a profile, a key prefix and a size limit:

| feature     | profile                                   | prefix                                   | max size                                 |
| ----------- | ----------------------------------------- | ---------------------------------------- | ---------------------------------------- |
| attachments | `FILES_STORAGE_PROFILE` (`default`)       | `FILES_STORAGE_PREFIX` (`attachments`)   | `FILES_MAX_FILE_SIZE_MB` (10 MB)         |
| templates   | `TEMPLATES_STORAGE_PROFILE` (`default`)   | `TEMPLATES_STORAGE_PREFIX` (`templates`) | `TEMPLATES_MAX_FILE_SIZE_MB` (10 MB)     |
| job results | `JOB_RESULTS_STORAGE_PROFILE` (`default`) | `JOB_RESULTS_STORAGE_PREFIX` (`jobs`)    | `JOB_RESULT_MAX_BYTES` (209715200 bytes) |

### Helm

`backend.storage.profiles` lists the profiles the chart sets up: `default`, `s3` or both.

`default` is `storage-local` on the `<fullname>-backend-filestore` PVC (ReadWriteMany,
`netapp-file-standard`, 1Gi) mounted at `/app/files`, or `storage-memory`. The chart keeps the PVC
on uninstall unless `global.forceCleanup` is set; the PR close workflow deletes a PR slot's.

`s3` is `storage-s3`. Its endpoint, bucket and credentials come from `vault.secretPath` under their
env var names: `STORAGE_PROFILE_S3_ENDPOINT`, `STORAGE_PROFILE_S3_BUCKET_NAME`,
`STORAGE_PROFILE_S3_ACCESS_KEY` and `STORAGE_PROFILE_S3_SECRET_KEY`. Every key must be there.
`s3.prefix`, `s3.port`, `s3.useSsl` and `s3.timeoutMs` set its `PREFIX`, `PORT`, `USE_SSL` and
`TIMEOUT_MS` when set.

| environment          | `profiles`   | attachments, templates, job results |
| -------------------- | ------------ | ----------------------------------- |
| PR                   | `default`    | `default`                           |
| dev, test, UAT, prod | `default,s3` | `s3`                                |

The chart fails on a profile other than `default` or `s3`, a feature profile that is not listed,
`s3` without `vault.enabled`, an invalid `s3.prefix`, `s3.port`, `s3.useSsl` or `s3.timeoutMs`, a
`default` backend other than `storage-local` or `storage-memory`, `storage-memory` with more than
one replica or with autoscaling, `storage-local` without an absolute `defaultBasePath`, and a
malformed feature prefix.

## File store

`fileStore` (`backend/src/core/services/fileStore.ts`) writes and deletes files for every feature.

An upload is virus scanned when the `antivirus` feature is on, then stored, then its `soba.file` row
and the feature's link row are written in one transaction. An infected file is refused with 422. A
file is refused with 503 when the scanner is unavailable or the scan ends without a verdict. Neither
is stored. If the rows fail, the stored bytes are deleted. Uploads are multipart with one file,
whose name is at most 255 UTF-8 bytes.

A delete removes the rows, then the bytes. A file shared by several links is deleted only when its
last link goes. A failed byte delete is logged and leaves the bytes unreferenced.

Downloads go through `sendStoredFile`. PDF, PNG, JPEG, GIF and WebP can be shown inline; plain
text, CSV, Microsoft Office and OpenDocument files download as attachments. Both keep their declared
type. Anything else downloads as `application/octet-stream`. Every download (streamed or redirect)
sends `Cache-Control: private, no-store`; streamed files also send `X-Content-Type-Options: nosniff`
and `Content-Security-Policy: sandbox; default-src 'none'`. A file whose bytes are missing returns 503.

`pnpm db:dev-data --purge` and `--reset` delete the stored bytes of the files they remove, so they
need the backend's storage settings. Files on a profile they cannot resolve are skipped and counted.

## Attachments

Feature `files`. An attachment belongs to one submission through `submission_file`.

| route                                  | does                                                                 |
| -------------------------------------- | -------------------------------------------------------------------- |
| `POST /api/v1/files?submissionId=<id>` | multipart file; returns `id`, `name`, `originalName`, `size`, `type` |
| `GET /api/v1/files/:id`                | download                                                             |
| `DELETE /api/v1/files/:id`             | delete                                                               |

Responses on the `/api/v1/files` surface carry `X-Robots-Tag: noindex, nofollow` (set ahead of
`apiRateLimit`, after app-wide CORS and global rate limiting). The routes need `submit-mode`; upload
and delete take anonymous and signed-in callers, while `GET /api/v1/files/:id` requires a signed-in
caller and refuses anonymous callers with 401 before looking up the file. Upload refuses a body with
no `Content-Length` with 411 `length_required`, closing the connection, then authorizes against the
query `submissionId`, checks the declared length, and takes a concurrency slot
(`FILES_MAX_CONCURRENT_UPLOADS`, default 10 per pod) before parsing the multipart body; the slot is
held until the file is stored and its temp copy removed. Access and the submission's state are
checked again after parsing, and the state once more when the file is linked: an upload to a
submission that stops taking uploads meanwhile gets 409 `upload_closed`, or 404 when the
submission is deleted, and is not kept. A multipart `submissionId`, when sent, must match the
query parameter (400 `upload_invalid`). A full pod returns 503 `upload_busy` with `Retry-After: 5`.
A declared `Content-Length` over the file limit plus 2 MiB is 413 `file_too_large`. Browsers read no
response until their upload ends, so the upload route's own refusals before parsing keep the
connection for a body within that size and Node reads and discards it. A larger body gets
`Connection: close` instead; behind the OpenShift router the browser then
sees the answer only after the router drops the connection, about 18 s per attempt, and Chrome may
resend the whole request first. Responses from `checkJwt`, the rate limiter and the feature flag
never close the connection. Access comes from the owning submission
(see [Submission participants](workspace-access-model.md#submission-participants)): `download` (a
signed-in caller with a read grant) to download, `write` to upload or delete while it is in
progress, and `submission_update` on the form to delete from a submitted one. A file whose
submission is deleted returns 404 and keeps its rows and bytes.

The file is written to temp storage as it arrives, as `upload-<uuid>`, and streamed from there into
the virus scan and then the store, each through streams of its own that are closed when the step
ends. A file over the limit, or from a client that drops, is removed as the parse fails; any other
upload's temp copy is removed before the answer. A file temp storage cannot write gets 500. The job
sweeper removes `upload-*` files more than an hour old: those a process left when it stopped
mid-upload or failed to remove, here or on another pod sharing the mount. `storage-s3` reads the
staged file once for its length and checksums, then sends it in one request, which a 5xx fails
rather than retries. The scan sends the file to clamd no faster than clamd reads it, so memory held
stays small whatever the file's size. Template and print uploads are read into memory.

Staff download an attachment through `GET /api/v1/design/submissions/:id/files/:fileId`, which
needs sign-in, `design-mode`, the `files` feature and `submission_read` on the form. A file not
attached to that submission returns 404.

Removing a file from the form deletes it at once, not when the answers are next saved, so a draft
saved earlier can still reference it.

Extensions in `BLOCKED_FILE_EXTENSIONS` (`backend/src/features/files/config.ts`) are refused with
415 whatever the form allows. `GET /api/v1/meta/files-config` returns them and the upload limit.

The BC Gov file component (`bcgov-file`, from `bcgov/formio-components`) stores files through the
`chefs` storage provider. `frontend/src/features/formio-v5/registerBcgovFormio.ts` registers both
when the `files` feature is enabled and allowed by the app's `NEXT_PUBLIC_SOBA_FEATURES_ALLOWED`.
The provider uploads to `/api/v1/files?submissionId=<id>` with the submission being filled (it still
sends the id as a multipart field too, and the API refuses a mismatch), and downloads and deletes at
`/api/v1/files/<id>` from the file's `id`. The submission data keeps each file's URL as
`<api>/files/<id>`. Older submissions can hold `<api>/submit/files/<id>`, a path the API does not
serve; the provider does not read the stored URL, but an export without `DESIGNER_APP_URL` keeps it.
Anonymous fill pages, and submission view and confirmation pages where `isOwnSubmission` is false,
rewrite `file` and `bcgov-file` components with `uploadOnly: true` and
`image: false`, showing file names with no download links or image previews (which also removes
Form.io's image-mode camera button and image-only picker filter).
Shared pages therefore show no file links even when the viewer is signed in; signing in alone does
not make the submission their own. A submission access token does not grant file downloads.

The component keeps each file in the browser (IndexedDB, or localStorage up to 3 MB a file where
IndexedDB is missing) until it uploads, and retries while the browser is online. A kept file
belongs to the user who added it and to the submission being filled
(`frontend/src/features/formio-v5/fillFormOptions.ts` sets the component's `offlineScope` to the
submission id). It is restored into that submission's form when the same user opens it for writing
in the same browser, including after "Reload latest version". Submit stays disabled while a file is
pending. A record of each upload stays in the browser until a submit carries the file, or for 30
days.

`frontend/public/formio-v5/bcgov-file.css` applies Form.io's `.formio-component-file` rules to
`bcgov-file`, which matches them only through its `customClass`.

## Templates

Feature `templates`. A template is a named file of a type, bound to one form version through
`document_template`. A version holds at most one template of each type. The types and the
extensions each accepts are `TEMPLATE_TYPES` and `TEMPLATE_TYPE_EXTENSIONS` in
`lib/src/schemas/templates.ts`: `cdogs` takes docx, xlsx and html. A template uploaded without a
name takes its type's name.

Each type needs a feature, `TEMPLATE_TYPE_FEATURES`: `cdogs` needs `document-generation`. Uploading
or replacing a file of a type whose feature is not available to the form returns 400. Listing,
downloading, renaming and deleting do not check it.

| route                                   | body                              | permission                            |
| --------------------------------------- | --------------------------------- | ------------------------------------- |
| `GET /api/v1/templates?formId=`         |                                   | `form_read`, `document_template_read` |
| `POST /api/v1/templates?formVersionId=` | multipart `file`, `type`, `name`? | `document_template_create`            |
| `GET /api/v1/templates/:id`             |                                   | `form_read`, `document_template_read` |
| `GET /api/v1/templates/:id/content`     |                                   | `form_read`, `document_template_read` |
| `PUT /api/v1/templates/:id/content`     | multipart `file`                  | `document_template_create`            |
| `PATCH /api/v1/templates/:id`           | `name`                            | `document_template_create`            |
| `DELETE /api/v1/templates/:id`          |                                   | `document_template_delete`            |

The routes need sign-in and `design-mode`. Templates can be changed on any version, published ones
included. Templates of a deleted form or form version return 404.

Creating a draft with `fromFormVersionId` (`POST /api/v1/design/form-versions`) gives the draft the
source version's templates, pointing at the same files. Replacing a template's file stores a new
file for that template only.

Rendering needs the `document-generation` and `templates` features:

| route                                          | access                                       | does                                                                                |
| ---------------------------------------------- | -------------------------------------------- | ----------------------------------------------------------------------------------- |
| `GET /api/v1/submit/submissions/:id/templates` | the submitter `render` rule                  | the id of the form version's `cdogs` template, and `renderAvailable`                |
| `POST /api/v1/submit/submissions/:id/print`    | the submitter `render` rule                  | renders `templateId` with the saved submission                                      |
| `GET /api/v1/design/submissions/:id/templates` | `submission_read`                            | the form version's `cdogs` templates with file name and date, and `renderAvailable` |
| `POST /api/v1/design/submissions/:id/print`    | `submission_read`                            | renders `templateId` with the saved submission                                      |
| `POST /api/v1/design/print-upload/:id`         | `submission_read`, `submission_print_upload` | renders the multipart `file` with the saved submission `:id`, without storing it    |

The `render` rule needs access to the submission and `document_template_read`. Only `cdogs`
templates render, and only saved answers print; printing unsaved ones needs a new route.
`renderAvailable` is false when no backend serves the form. A print takes `options` (`convertTo`:
`pdf`, `reportName`); an upload takes them as multipart fields, and its file is virus scanned. Print
is rate limited by `RATE_LIMIT_RENDER_*`. Each pod renders at most
`DOCUMENT_GENERATION_MAX_CONCURRENT` (2) at a time and returns 503 beyond that; an upload takes its
slot before its body is read. A template that cannot be rendered, an infected upload, or a print
with no saved data returns 422. An unavailable backend, scanner or template bytes, or a scan that
ends without a verdict, return 503. The upload has its own path so its route can wait out the scan
(300s, like the other uploads).
