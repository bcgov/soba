# SOBA Helm Chart

Deploys the SOBA application stack: **backend** (Express API), **frontend** (Next.js),
and optionally **Form.io** with **MongoDB**.

## Why a Custom Chart

An existing [bcgov/helm-charts formio chart](https://github.com/bcgov/helm-charts/tree/master/charts/formio)
is available but does not meet the requirements of this project. After reviewing
its templates and values, the following limitations were identified:

**No Kubernetes Secrets.** The bcgov chart passes all credentials — MongoDB root
password, Form.io admin password, JWT secret, and the full `NODE_CONFIG` JSON — as
plaintext environment variables in Deployment specs. There are no Secret resources
in the chart. Credentials are visible in `kubectl get deployment -o yaml` output
and in pod specs.

**NODE_CONFIG must be manually assembled.** The chart expects a raw JSON string for
`nodeConfig` that includes the MongoDB connection URI and JWT secret. Users must
hand-construct this value with embedded credentials. The SOBA chart builds
`NODE_CONFIG` dynamically from component values and injects secrets from Kubernetes
Secret resources.

**MongoDB uses a Deployment, not a StatefulSet.** The chart deploys MongoDB as a
`Deployment` backed by two PVCs (init scripts + data). Deployments do not provide
stable network identities, ordered pod management, or safe scaling — properties
required for a database workload. Scaling the replica count would cause multiple
pods to compete for the same PVC. A StatefulSet with per-pod PersistentVolumeClaims
is the correct abstraction for MongoDB.

**No path to high availability.** The single-pod Deployment model cannot support
MongoDB replica sets. There is no mechanism for horizontal scaling or failover.
As SOBA's availability requirements grow, we need a MongoDB deployment model
that can evolve toward replica sets or a managed service.

**Labels do not follow Kubernetes conventions.** The chart uses `app:` and
`release:` labels rather than the standard `app.kubernetes.io/*` label taxonomy.
This prevents consistent label selectors across NetworkPolicies, monitoring,
and service meshes when Form.io and MongoDB are deployed alongside the SOBA
backend and frontend.

**No data protection on uninstall.** PVCs have no `helm.sh/resource-policy: keep`
annotation, so `helm uninstall` deletes MongoDB data. The SOBA chart retains
secrets and PVCs by default and provides an explicit `forceCleanup` flag for
controlled teardown.

**Legacy chart API.** The chart uses Helm v2's `apiVersion: v1` and includes
infrastructure-specific defaults (Trident storage annotations) that would require
overriding in our environment.

By managing Form.io and MongoDB as internal templates within the SOBA chart, we
gain control over secret generation, label consistency, network policy integration,
data retention, and the ability to swap between internal and external backing
services without changing the chart structure.

## Prerequisites

- Helm 3.x
- Kubernetes 1.27+
- **PostgreSQL** — the database is **not** included in this chart and must be
  provisioned separately (managed service, Bitnami sub-chart, CrunchyDB operator, etc.)
- **Valkey** and **ClamAV** — one of each per namespace, installed by hand from
  `deployments/helm/valkey` and `deployments/helm/clamav` as releases named `valkey` and `clamav`
  (see each chart's README). No pipeline installs them. This chart only adds the
  `<release>-valkey` and `<release>-clamav` aliases that point at them. Every deployment runs the
  cache, message bus and event streams on Valkey (`cache-redis`, `messagebus-redis`,
  `eventstream-redis`), and the chart refuses the per-pod `*-memory` plugins. Releases that share a
  namespace (test and UAT in `b82f30-test`, PR slots in `b82f30-dev`) share its Valkey under
  per-release prefixes.

## Chart Structure

```
templates/
├── _helpers.tpl                 # Naming, labels, URL helpers
├── networkpolicy.yaml           # Inter-component + ingress traffic rules
├── pdb.yaml                     # PodDisruptionBudgets, see Node Drains
├── secrets/
│   ├── db-secret.yaml           # DATABASE_URL or DB_PASSWORD
│   └── formio-secret.yaml       # Form.io admin creds, JWT secret, NODE_CONFIG
│   └── submission-token-secret.yaml       # submission access token secret
├── backend/
│   ├── deployment.yaml
│   ├── service.yaml
│   ├── route.yaml               # OpenShift Route (enabled by default)
│   ├── ingress.yaml             # Kubernetes Ingress (disabled by default)
│   ├── hpa.yaml                 # HorizontalPodAutoscaler
│   ├── migration-job.yaml       # Pre-install/pre-upgrade: drizzle migrate + seed
│   ├── configmap-app.yaml       # General app config
│   ├── configmap-formio.yaml    # Form.io plugin config
│   ├── configmap-document-generation.yaml # Document generation plugin config
│   ├── configmap-sso.yaml       # SSO / JWT config
│   ├── configmap-ratelimit.yaml # Rate limiting config
│   ├── configmap-storage.yaml   # Storage profiles and the features that use them
│   └── pvc-filestore.yaml       # File store PVC for a storage-local default profile
├── frontend/
│   ├── deployment.yaml
│   ├── service.yaml
│   ├── route.yaml
│   ├── ingress.yaml
│   ├── hpa.yaml
│   └── configmap.yaml
├── formio/
│   ├── deployment.yaml          # Only when formio.internal.enabled=true
│   ├── service.yaml
│   ├── configmap.yaml
│   ├── purge-cronjob.yaml       # Daily removal of deleted records, see Form.io Purge
│   ├── purge-configmap.yaml     # Its script, files/formio-purge.cjs
│   └── purge-networkpolicy.yaml # Lets it reach MongoDB
└── mongodb/
    ├── statefulset.yaml         # Only when mongodb.internal.enabled=true
    └── service.yaml
```

## Frontend API bootstrap

The frontend ConfigMap wires two base URLs (see `frontend/src/shared/config/runtimeConfig.ts`):

| Variable                        | Purpose                                                                                                                            |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_SOBA_API_BASE_URL` | Browser / client — public HTTPS URL from `soba.backendHost` (Route or Ingress).                                                    |
| `SOBA_API_INTERNAL_URL`         | Next.js server (SSR) — cluster Service DNS: `http://<release>-backend.<namespace>.svc.cluster.local:<backend.service.port>/api/v1` |

Override the internal URL with `frontend.internalApiBaseUrl` if you use a mesh, split namespaces, or a different Service name.

## Frontend Health Checks

| Check     | Address              | Needs the backend | When it fails                                         |
| --------- | -------------------- | ----------------- | ----------------------------------------------------- |
| startup   | `<routePath>/`       | yes               | the pod gets no traffic, and restarts after 5 minutes |
| readiness | `<routePath>/health` | no                | the pod gets no traffic                               |
| liveness  | `<routePath>/health` | no                | the pod restarts                                      |

The startup check runs until it passes once, and the other two start after that. So a deploy fails
when the new frontend cannot reach the backend, and the old pods keep serving. Once started, a pod
stays in service while the backend is down and shows its own error page.

A pod that starts during an outage gets no traffic until it reaches the backend. After 5 minutes it
restarts and tries again, with a growing delay between restarts, so it can come back a few minutes
after the backend does.

The times are in `frontend.startupProbe`, `frontend.readinessProbe` and `frontend.livenessProbe`.

## Health Check Times

A check fails when the pod takes longer than `timeoutSeconds` to answer. Three failures in a row
restart the pod (`livenessProbe`) or take it out of service (`readinessProbe`).

| Component | `livenessProbe.timeoutSeconds` | `readinessProbe.timeoutSeconds` | A stuck pod restarts within |
| --------- | ------------------------------ | ------------------------------- | --------------------------- |
| backend   | 10                             | 5, and 10 on PR environments    | 100 seconds                 |
| frontend  | 10                             | 5                               | 100 seconds, once started   |
| Form.io   | 20                             | 20                              | 110 seconds                 |

The restart times include the 30 seconds a pod gets to shut down. Form.io validates submits one at a
time, so its health check waits behind them. With a shorter limit a busy pod restarts, and the other
one gets its submits as well.

## Node Drains

The backend, each frontend app and Form.io get a PodDisruptionBudget wherever they can run more than
one pod: `replicas`, or `autoscaling.maxReplicas` with autoscaling on, is above 1. A drain then takes
one pod of a component at a time, and waits while another is down. Pods that are not ready can always
be moved, so a component whose pods are all failing does not block the drain. With the backend down,
a moved frontend pod cannot start, so the drain waits before it takes the app's last ready pod.

A budget does not help a component with one pod, or when a node crashes.

## Database Configuration

PostgreSQL must be running and reachable before deploying. The chart supports two
configuration styles:

### Option 1: Full connection URI

Provide a complete `DATABASE_URL`. This takes precedence over component values.

```bash
helm upgrade --install my-soba ./deployments/helm/soba \
  --set database.uri="postgresql://user:password@db-host:5432/soba"
```

### Option 2: Individual components

Provide host, port, user, password, and database name separately. The backend
constructs the connection string at runtime.

```bash
helm upgrade --install my-soba ./deployments/helm/soba \
  --set database.host=my-postgres \
  --set database.port=5432 \
  --set database.user=postgres \
  --set database.password=secret \
  --set database.name=soba
```

### Where values end up

Database values are split across a **ConfigMap** and a **Secret**. For a release
named `my-soba`:

| Value                    | Default    | Resource                        | Key                 | Description                                    |
| ------------------------ | ---------- | ------------------------------- | ------------------- | ---------------------------------------------- |
| `database.uri`           | `""`       | Secret `my-soba-db`             | `DATABASE_URL`      | Full PostgreSQL URI (takes precedence)         |
| `database.host`          | `""`       | ConfigMap `my-soba-backend-app` | `DB_HOST`           | Hostname (used when `uri` is empty)            |
| `database.port`          | `"5432"`   | ConfigMap `my-soba-backend-app` | `DB_PORT`           | Port                                           |
| `database.user`          | `postgres` | ConfigMap `my-soba-backend-app` | `DB_USER`           | Username                                       |
| `database.password`      | unset      | Secret `my-soba-db`             | `DB_PASSWORD`       | Password (random 24-char generated if omitted) |
| `database.name`          | `soba`     | ConfigMap `my-soba-backend-app` | `DB_NAME`           | Database name                                  |
| `database.adminDatabase` | `postgres` | ConfigMap `my-soba-backend-app` | `DB_ADMIN_DATABASE` | Admin database for migration CREATE DATABASE   |
| `database.poolMax`       | `"10"`     | ConfigMap `my-soba-backend-app` | `DB_POOL_MAX`       | Max connection pool size                       |

When `database.uri` is set, the component values (`host`, `port`, `user`, `name`)
are **not** written to the ConfigMap — the backend uses `DATABASE_URL` from the
Secret exclusively. `DB_PASSWORD` is only written to the Secret when `database.uri`
is empty.

## Document Generation Configuration

Document-generation plugin configuration is split between ConfigMap (non-secret)
and Vault/Kubernetes Secret (secret) values.

### Non-secret values (ConfigMap `<fullname>-backend-document-generation`)

| Helm value                                     | Env var                              | Used by                  |
| ---------------------------------------------- | ------------------------------------ | ------------------------ |
| `backend.config.documentGenerationDefaultCode` | `DOCUMENT_GENERATION_DEFAULT_CODE`   | default backend resolver |
| `backend.documentGeneration.maxConcurrent`     | `DOCUMENT_GENERATION_MAX_CONCURRENT` | render concurrency cap   |
| `backend.documentGeneration.cdogsV2.endpoint`  | `PLUGIN_CDOGS_V2_ENDPOINT`           | cdogs-v2 adapter         |
| `backend.documentGeneration.cdogsV2.tokenUrl`  | `PLUGIN_CDOGS_V2_TOKEN_URL`          | cdogs-v2 adapter         |
| `backend.documentGeneration.cdogsV3.endpoint`  | `PLUGIN_CDOGS_V3_ENDPOINT`           | cdogs-v3 adapter         |

### Secret values (Vault template in backend Deployment)

| Vault key                       | Env var                         |
| ------------------------------- | ------------------------------- |
| `PLUGIN_CDOGS_V2_CLIENT_ID`     | `PLUGIN_CDOGS_V2_CLIENT_ID`     |
| `PLUGIN_CDOGS_V2_CLIENT_SECRET` | `PLUGIN_CDOGS_V2_CLIENT_SECRET` |

## Tenant Engine Configuration

The tenant engine serves `GET /me/tenants`. It has no secrets: `cstar-v1` calls CSTAR with the
signed-in user's own token. ConfigMap `<fullname>-backend-tenant-engine`:

| Helm value                                | Env var                        | Used by                 |
| ----------------------------------------- | ------------------------------ | ----------------------- |
| `backend.config.tenantEngineDefaultCode`  | `TENANT_ENGINE_DEFAULT_CODE`   | default engine resolver |
| `backend.tenantEngine.cstarV1.apiBaseUrl` | `PLUGIN_CSTAR_V1_API_BASE_URL` | cstar-v1 adapter        |
| `backend.tenantEngine.cstarV1.timeoutMs`  | `PLUGIN_CSTAR_V1_TIMEOUT_MS`   | cstar-v1 adapter        |

## Workflow Engine Configuration

The workflow engine starts and tracks workflows. It has no secrets: `cs-workflow-v1` calls the
Connected Services workflow API with the signed-in user's own token. `workflow-noop` (the default)
starts nothing. ConfigMap `<fullname>-backend-workflow-engine`:

| Helm value                                       | Env var                              | Used by                 |
| ------------------------------------------------ | ------------------------------------ | ----------------------- |
| `backend.config.workflowEngineDefaultCode`       | `WORKFLOW_ENGINE_DEFAULT_CODE`       | default engine resolver |
| `backend.workflowEngine.csWorkflowV1.apiBaseUrl` | `PLUGIN_CS_WORKFLOW_V1_API_BASE_URL` | cs-workflow-v1 adapter  |
| `backend.workflowEngine.csWorkflowV1.apiKey`     | `PLUGIN_CS_WORKFLOW_V1_API_KEY`      | cs-workflow-v1 adapter  |
| `backend.workflowEngine.csWorkflowV1.timeoutMs`  | `PLUGIN_CS_WORKFLOW_V1_TIMEOUT_MS`   | cs-workflow-v1 adapter  |

## Notification Configuration

Notification sends email. `notification-noop` (the default) sends nothing; `notify-v1` calls BC Gov
Notify with an API key. ConfigMap `<fullname>-backend-notification`:

| Helm value                                | Env var                              | Used by                       |
| ----------------------------------------- | ------------------------------------ | ----------------------------- |
| `backend.config.notificationDefaultCode`  | `NOTIFICATION_DEFAULT_CODE`          | default notification resolver |
| `backend.notification.dailyLimit`         | `NOTIFICATION_DAILY_LIMIT`           | every email job               |
| `backend.notification.dailyResetTimeZone` | `NOTIFICATION_DAILY_RESET_TIME_ZONE` | every email job               |
| `backend.notification.notifyV1.endpoint`  | `PLUGIN_NOTIFY_V1_ENDPOINT`          | notify-v1 adapter             |
| `backend.notification.notifyV1.timeoutMs` | `PLUGIN_NOTIFY_V1_TIMEOUT_MS`        | notify-v1 adapter             |

The environment sends up to `NOTIFICATION_DAILY_LIMIT` emails a day (3000 when unset, under
Notify's 100,000 a month over 31 days; 100 in PR environments), counting from midnight in
`NOTIFICATION_DAILY_RESET_TIME_ZONE` (`America/Vancouver` when unset). An email job past it waits
until the next midnight. When Notify answers 429, every email job waits a minute, doubling with
each 429 in a row, up to an hour. Each environment counts only its own sends, so environments that
share a Notify key share its quota, and their limits together should stay under it. Every backend
pod reads the same count, but sends in flight together can pass the limit by up to the backend's
pods times `JOB_LIGHT_CONCURRENCY` on a day that reaches it, so keep `dailyLimit` that far under
3225 (100,000 / 31). Prod sets 3200: 6 pods at most, 4 light workers each, so at most 3224 a day.
Lower it when either grows. A `dailyLimit` outside 1 to 100000 fails the render; an invalid zone
stops startup.

### Secret values (Vault template in backend Deployment)

| Vault key                  | Env var                    |
| -------------------------- | -------------------------- |
| `PLUGIN_NOTIFY_V1_API_KEY` | `PLUGIN_NOTIFY_V1_API_KEY` |

## User Search Configuration

User search finds people to add to a workspace or a form's team, across every enabled plugin.
`backend.features.user-search` turns it on; the migration leaves it disabled. With no plugins
listed, nothing is searched. `user-search-soba` searches Soba's own users and needs no config.
ConfigMap `<fullname>-backend-user-search`:

| Helm value                             | Env var                      | Used by              |
| -------------------------------------- | ---------------------------- | -------------------- |
| `backend.config.userSearchPlugins`     | `USER_SEARCH_PLUGINS`        | user search registry |
| `backend.userSearch.cssV1.apiBaseUrl`  | `PLUGIN_CSS_V1_API_BASE_URL` | css-v1 adapter       |
| `backend.userSearch.cssV1.environment` | `PLUGIN_CSS_V1_ENVIRONMENT`  | css-v1 adapter       |
| `backend.userSearch.cssV1.tokenUrl`    | `PLUGIN_CSS_V1_TOKEN_URL`    | css-v1 adapter       |
| `backend.userSearch.cssV1.timeoutMs`   | `PLUGIN_CSS_V1_TIMEOUT_MS`   | css-v1 adapter       |

### Secret values (Vault template in backend Deployment)

Injected only when `css-v1` is in `backend.config.userSearchPlugins`; the pod fails to start if
either key is missing.

| Vault key                     | Env var                       |
| ----------------------------- | ----------------------------- |
| `PLUGIN_CSS_V1_CLIENT_ID`     | `PLUGIN_CSS_V1_CLIENT_ID`     |
| `PLUGIN_CSS_V1_CLIENT_SECRET` | `PLUGIN_CSS_V1_CLIENT_SECRET` |

## Post-Submission Action Configuration

Actions that run after a submit are plugins, run as jobs while `backend.features.post-submission`
is on; the After Submission tab shows on every workspace and form then. The list names the action
codes this environment runs, comma-separated; with none listed, a submit queues no actions. A listed
code with no installed plugin, or one whose settings keep it from loading, stops the backend from
starting. Set in ConfigMap `<fullname>-backend-app` only when non-empty:

| Helm value                                               | Env var                                               | Used by                       |
| -------------------------------------------------------- | ----------------------------------------------------- | ----------------------------- |
| `backend.config.postSubmissionActionPlugins`             | `POST_SUBMISSION_ACTION_PLUGINS`                      | post-submission actions       |
| `backend.config.postSubmissionEmailPackageMaxFileMb`     | `PLUGIN_POST_SUBMISSION_EMAIL_PACKAGE_MAX_FILE_MB`    | post-submission-email-package |
| `backend.config.postSubmissionEmailPackageMaxPackageMb`  | `PLUGIN_POST_SUBMISSION_EMAIL_PACKAGE_MAX_PACKAGE_MB` | post-submission-email-package |
| `backend.config.postSubmissionEmailPackageRetentionDays` | `PLUGIN_POST_SUBMISSION_EMAIL_PACKAGE_RETENTION_DAYS` | post-submission-email-package |

`post-submission-log` only logs that it ran. No environment lists it; a local run can.

`post-submission-email-addresses` emails a notice to a list of up to 100 addresses through the
active notification plugin, within the daily email limit (see Notification Configuration); past
it, the rest of a list waits for the next day. Its feature,
`backend.features.post-submission-email`, applies to every workspace and form while its status is
`enabled`. Every environment lists the plugin and enables both features. Dev, PR, test and UAT send
through Notify test, which delivers only to its safelist; prod sends through Notify. Sending needs
`backend.features.notifications` enabled, `notificationDefaultCode: notify-v1`,
`notification.notifyV1.endpoint`, and `PLUGIN_NOTIFY_V1_API_KEY` in the Vault secret; without them,
email jobs end cancelled.

`post-submission-email-package` (Submit to Email) emails each address on a list of up to 100 a link
to a package of a submission when it is first submitted: a zip of a PDF rendered with the form
version's CDOGS template and the files uploaded with the submission. The package is built in temp
storage, stored as the job's result in the job results storage, and downloaded only by signed-in
users who can read the submission, while the feature is on for its form. Its emails count toward
the daily email limit. A package is kept `postSubmissionEmailPackageRetentionDays` (default 7),
counted again each time its email step starts. While that step has not succeeded, the package is
kept until the step's job is deleted under `backend.jobs.deadRetentionDays` (default 90), so a
re-run can still send it; deleting the submission frees it at the next sweep.

Its feature, `backend.features.post-submission-email-package`, is scoped: while its status is
`enabled`, it applies only to the workspaces and forms granted it on the Administration "Feature
access" page (`/admin/feature-scopes`). Every environment lists the plugin and enables the feature,
so it is off for each workspace and form until granted. PR keeps packages one day, with its other
job results. Without notifications enabled, package jobs end cancelled before they build anything.
To use it in a workspace or form:

1. Grant the workspace or form on the Feature access page.
2. Check that the job results storage works in that environment; UAT and prod have not stored a job
   result yet.
3. Give each form version that should send packages a CDOGS template. A submission to a version
   without one sends nothing.
4. On the granted workspace's or form's After Submission tab, turn Submit to Email on and add its
   addresses.
5. Optionally, set the size and retention settings in the table above. Empty keeps 25 MB per
   upload, 100 MB per package and 7 days, and a value out of range fails the render.

To turn it off:

- At once, for some workspaces or forms: on the Feature access page, set their grants inactive or
  delete them. Submits stop queuing packages, queued package jobs end cancelled when they start,
  and links already emailed stop downloading.
- Everywhere: set the status to `"disabled"` in the values file and deploy.

Taking the code off `postSubmissionActionPlugins`, or turning `post-submission` off, stops new
packages but leaves links already emailed working.

To retire an action, take its code off the list first and remove its plugin in a later release.
Jobs already queued for a plugin that no pod has stay queued.

The confirmation screen settings are gated by `backend.features.confirmation-screen`, and each
setting by a feature of its own: `showConfirmationId` shows the Confirmation ID on the success page.
`allowSubmitterEmailCopy` lets submitters request an email containing their Confirmation ID and
applicable submission links, but never their answers. `showSubmissionAnswers` shows submitted answers
on the confirmation screen. `allowSubmitterPrint` lets submitters print their submission.
`allowSubmissionUrlSharing` lets anyone with the submission URL to view a completed submission on
public forms.

The confirmation screen feature is enabled in every environment. Copies send only while
`backend.features.notifications` is enabled. A signed in requester receives a link to their submission
and, on non-public forms, a link to their past submissions. An anonymous requester on a public
form receives a submission link only when `allowSubmissionUrlSharing` is enabled. Submission
answers are never included in email copies.

Copy requests are checked against hourly limits of their own; a request past one is refused with
429 `email_copy_limit_reached`. Sent copies also count toward the daily email limit. Set
in ConfigMap `<fullname>-backend-app` only when non-empty; a value outside 1 to 1000000 fails the
render:

| Helm value                                                | Env var                                         | Default |
| --------------------------------------------------------- | ----------------------------------------------- | ------- |
| `backend.config.submitterEmailCopySubmissionHourlyLimit`  | `SUBMITTER_EMAIL_COPY_SUBMISSION_HOURLY_LIMIT`  | 5       |
| `backend.config.submitterEmailCopyRecipientHourlyLimit`   | `SUBMITTER_EMAIL_COPY_RECIPIENT_HOURLY_LIMIT`   | 10      |
| `backend.config.submitterEmailCopyFormHourlyLimit`        | `SUBMITTER_EMAIL_COPY_FORM_HOURLY_LIMIT`        | 500     |
| `backend.config.submitterEmailCopyWorkspaceHourlyLimit`   | `SUBMITTER_EMAIL_COPY_WORKSPACE_HOURLY_LIMIT`   | 2000    |
| `backend.config.submitterEmailCopyEnvironmentHourlyLimit` | `SUBMITTER_EMAIL_COPY_ENVIRONMENT_HOURLY_LIMIT` | 5000    |

## Submission Access Token Configuration

Submission Access Token configuration is split between ConfigMap (non-secret)
and Vault/Kubernetes Secret (secret) values.

### Non-secret values (ConfigMap `<fullname>-backend-app`)

| Helm value                                       | Env var                               | Used by |
| ------------------------------------------------ | ------------------------------------- | ------- |
| `backend.config.submissionAccessTokenLifetimeMs` | `SUBMISSION_ACCESS_TOKEN_LIFETIME_MS` | 900000  |
|                                                  |

### Secret values (Vault template in backend Deployment)

| Vault key                        | Env var                          |
| -------------------------------- | -------------------------------- |
| `SUBMISSION_ACCESS_TOKEN_SECRET` | `SUBMISSION_ACCESS_TOKEN_SECRET` |

## Node Heap

| Helm value            | Env var        | Default                              | Used by                       |
| --------------------- | -------------- | ------------------------------------ | ----------------------------- |
| `backend.nodeOptions` | `NODE_OPTIONS` | `--max-old-space-size-percentage=65` | backend pods, Temporal worker |
| `formio.nodeOptions`  | `NODE_OPTIONS` | `--max-old-space-size=384`           | Form.io                       |

`backend.nodeOptions` gives the heap a share of each pod's own memory limit, so it follows
`backend.resources.limits.memory`. The rest of the limit is for what Node keeps outside the heap:
file buffers, code and native memory. A process that fills its heap logs `heap out of memory` as it
exits; a pod that passes its memory limit is killed with nothing logged. See
[Backend capacity](../../../docs/capacity.md) for how the share was measured.

`formio.nodeOptions` is a fixed number of MB. Change it when `formio.resources.limits.memory`
changes.

## Submit Body Limit

| Helm value                           | Env var                       | Default |
| ------------------------------------ | ----------------------------- | ------- |
| `backend.config.submitJsonBodyLimit` | `HTTP_SUBMIT_JSON_BODY_LIMIT` | `1mb`   |

The largest JSON body the submit API reads, which holds one submission's answers without its uploaded
files. A larger one gets 413 `request_too_large`. The backend refuses to start on anything but a whole
number of kb or mb.

Two limits are fixed. A body holding more than 30,000 values gets 413 too; every field and list item
counts as one, so a data grid of 2,700 rows and 10 columns fits. A body nested more than 64 levels deep
gets 400 `request_invalid`. See [Backend capacity](../../../docs/capacity.md) for how the limits were
measured.

## File Uploads

File upload storage settings live in ConfigMap `<fullname>-backend-storage`:

| Helm value                                  | Env var                         | Default       |
| ------------------------------------------- | ------------------------------- | ------------- |
| `backend.storage.filesStorageProfile`       | `FILES_STORAGE_PROFILE`         | `s3`          |
| `backend.storage.filesStoragePrefix`        | `FILES_STORAGE_PREFIX`          | `attachments` |
| `backend.storage.filesMaxFileSizeMb`        | `FILES_MAX_FILE_SIZE_MB`        | `10`          |
| `backend.storage.filesMaxConcurrentUploads` | `FILES_MAX_CONCURRENT_UPLOADS`  | `10`          |
| `backend.storage.s3.timeoutMs`              | `STORAGE_PROFILE_S3_TIMEOUT_MS` | empty         |

Each upload in progress is written to temp storage before it is scanned and stored: with
tempstorage-os, the backend's `/tmp` (see Job Result Files). `filesMaxConcurrentUploads` times
`filesMaxFileSizeMb`, 100 MB at the defaults, must fit under `backend.tempStorage.tmpSizeLimit`
beside what exports and package builds stage there.

`backend.storage.s3.timeoutMs` is the longest an `s3` profile request may send or receive nothing
before it fails; it is not a total deadline. Empty uses `backend.config.httpOutboundTimeoutMs`, else
half of `backend.config.httpRouteTimeoutMs`. The chart fails on anything but a whole number from 1
to `backend.config.httpRouteTimeoutMs` (60000 when empty), the most the backend accepts.
See [Profiles](../../../docs/files.md#profiles).

## Job Result Files

A background job can keep one file it produced, such as a submission export. Result files are not
virus-scanned: no one uploads them. They are kept for `backend.jobs.resultRetentionDays` (default 7)
and removed by the job sweeper, as are the files of jobs that failed or were stopped. Submit to
Email packages are kept by rules of their own (see Post-Submission Action Configuration). A job whose file
would pass `backend.jobs.resultMaxBytes` (default 200 MiB) fails. PR slots use 50 MiB and 1 day, as
their file store volume is 1 Gi. A running CSV export stages its result and a spool of its ticked
cells, which can be several times larger, in temp storage, and a package build stages its zip there,
with a copy of any upload whose size is not known. With tempstorage-os that is the
backend's `/tmp`, an emptyDir of `backend.tempStorage.tmpSizeLimit` (default 2Gi); past it the
kubelet evicts the pod.

| Helm value                                 | Env var                       | Default   |
| ------------------------------------------ | ----------------------------- | --------- |
| `backend.jobs.progressIntervalMs`          | `JOB_PROGRESS_INTERVAL_MS`    | 5000      |
| `backend.jobs.resultMaxBytes`              | `JOB_RESULT_MAX_BYTES`        | 209715200 |
| `backend.jobs.resultRetentionDays`         | `JOB_RESULT_RETENTION_DAYS`   | 7         |
| `backend.jobs.resultSweepBatch`            | `JOB_RESULT_SWEEP_BATCH`      | 100       |
| `backend.storage.jobResultsStorageProfile` | `JOB_RESULTS_STORAGE_PROFILE` | `s3`      |
| `backend.storage.jobResultsStoragePrefix`  | `JOB_RESULTS_STORAGE_PREFIX`  | `jobs`    |

Dev, test, UAT and prod keep results in the `s3` profile, PR slots in `default`. The backend refuses
to start with a results profile that is not configured, and the chart fails on one that
`backend.storage.profiles` does not list. On S3, a pod that stops between uploading a file and
recording it leaves the object behind, as can an interrupted multipart upload; a bucket lifecycle
rule that aborts incomplete uploads and expires `jobs/` objects after the retention cleans those up.

Submission export (`backend.features.submission-export`) is on in every environment; the designer
app's `featuresAllowed` lists it.

## Form Engine Sweep

A form, draft or submission write that fails after its Form.io document is stored leaves that document
with nothing pointing at it. Every backend pod sweeps for them: it takes the writes recorded in
`engine_write_intent` whose latest attempt is older than the grace period and deletes the documents
no row holds. Each release sweeps only its own writes, so releases can share a Form.io.

| Helm value                           | Env var                         | Default |
| ------------------------------------ | ------------------------------- | ------- |
| `backend.formEngineSweep.intervalMs` | `FORM_ENGINE_SWEEP_INTERVAL_MS` | 300000  |
| `backend.formEngineSweep.graceMs`    | `FORM_ENGINE_SWEEP_GRACE_MS`    | 3600000 |
| `backend.formEngineSweep.batch`      | `FORM_ENGINE_SWEEP_BATCH`       | 50      |

An interval of `"0"` pauses the sweep, and what it would delete waits. The backend refuses to start
with a grace period under 900000. A write that cannot be swept is tried again on later passes and logged
at warn with its attempts. `Form engine document of a committed write is missing`, at error, means a
form version or a submission revision points at a document Form.io no longer returns. It is logged on
every pass while Form.io still lists a copy of that document, until the missing one is restored.
Form.io only marks a deleted document, so until the [purge](#formio-purge) removes it, a submission
deleted by mistake can be restored in MongoDB by clearing its `deleted` field. Deleting a form also
marks its actions and submissions, so restoring one means clearing the field on those too.

## Form.io Purge

Form.io marks what it is asked to delete and never removes it, so the answers stay in MongoDB. The
CronJob `<fullname>-formio-purge` removes the forms, submissions and actions marked longer ago than
`afterDays`, whoever deleted them. After that, only a backup has them.

| Helm value               | Default      | What it sets                                          |
| ------------------------ | ------------ | ----------------------------------------------------- |
| `formio.purge.enabled`   | `true`       | `false` removes the CronJob; marked records then stay |
| `formio.purge.schedule`  | `0 10 * * *` | When it runs, in UTC                                  |
| `formio.purge.afterDays` | `7`          | Days a deleted record stays: a whole number from 1    |
| `formio.purge.resources` |              | The job's CPU and memory                              |

It is rendered only for a release that runs its own Form.io on an external MongoDB with an
`authSecretName`. PR deployments use dev's Form.io, so dev's purge covers their records.

The job runs [`files/formio-purge.cjs`](./files/formio-purge.cjs) in the Form.io image and connects
to MongoDB with Form.io's own credentials. The chart's network policy admits it to the pods of the
MongoDB release named `<fullname>-mongodb`. Each run logs how many documents it removed per
collection, and nothing from them. A run that fails is tried up to twice more, within 30 minutes in
all, then shows as a failed job; the next run removes what it left. `pnpm test:formio-purge` runs the
job as the chart renders it, against a real MongoDB.

## Database Migration

On every `helm install` and `helm upgrade`, a Kubernetes Job runs **before** the
app pods start (Helm `pre-install,pre-upgrade` hook). The Job:

1. Creates the database if it doesn't exist (via `DB_ADMIN_DATABASE`)
2. Runs Drizzle schema migrations
3. Seeds reference data (roles, statuses, features, system user)
4. Applies per-environment feature status (see below)

The seed is fully idempotent (`ON CONFLICT DO NOTHING`), so it's safe to run on
every deploy.

To disable automatic migration:

```bash
--set backend.migration.enabled=false
```

## Feature Status per Environment

Migrations insert each feature with the same status everywhere. `backend.features`
overrides that per environment, rendered into the migration Job's `env` and
applied to `soba.feature` by the seed step.

It is rendered inline rather than through a ConfigMap because the Job is a
`pre-install,pre-upgrade` hook, and Helm creates hook resources before
ConfigMaps.

| Helm value                       | Env var                     | Effect                          |
| -------------------------------- | --------------------------- | ------------------------------- |
| `backend.features.<code>: ""`    | `FEATURE_<CODE>_STATUS=""`  | leave the migrated status alone |
| `backend.features.<code>: "..."` | `FEATURE_<CODE>_STATUS=...` | set the feature to that status  |

Values are quoted `feature_status` codes: `enabled`, `disabled`, `experimental`,
`deprecated`. Anything else fails `helm template`, including an unquoted `false`
or `off`, which YAML would otherwise turn into "no opinion".

The value is applied by the seed inside the migration Job, so it takes effect on
the next deploy rather than immediately, and the stored status is what the
application reads thereafter.

```bash
# enable the development data generator in a PR or dev namespace
--set backend.features.dev-data=enabled
```

`dev-data` gates `pnpm db:dev-data` and must stay disabled in production.

## Internal Sub-Charts

Form.io and MongoDB are managed as **internal components** — not Helm sub-chart
dependencies, but templates within this chart that are conditionally rendered.

### Form.io

| Mode                   | Configuration                                                       | What happens                                       |
| ---------------------- | ------------------------------------------------------------------- | -------------------------------------------------- |
| **Internal** (default) | `formio.internal.enabled=true`                                      | Deploys a Form.io pod + service inside the release |
| **External**           | `formio.internal.enabled=false` + `formio.external.url=https://...` | No Form.io pods; backend connects to external URL  |

The backend's Form.io plugin settings are in ConfigMap `<fullname>-backend-formio`:

| Helm value                 | Env var                       | Used by          |
| -------------------------- | ----------------------------- | ---------------- |
| `backend.formio.timeoutMs` | `PLUGIN_FORMIO_V5_TIMEOUT_MS` | formio-v5 client |

### MongoDB

| Mode                   | Configuration                                                           | What happens                                      |
| ---------------------- | ----------------------------------------------------------------------- | ------------------------------------------------- |
| **Internal** (default) | `mongodb.internal.enabled=true`                                         | Deploys a MongoDB StatefulSet with a PVC          |
| **External**           | `mongodb.internal.enabled=false` + `mongodb.external.uri=mongodb://...` | No MongoDB pods; Form.io connects to external URI |

## Networking: Routes vs. Ingress

The chart supports both **OpenShift Routes** (default) and **Kubernetes Ingress**.

| Platform   | Configuration                                                                                             |
| ---------- | --------------------------------------------------------------------------------------------------------- |
| OpenShift  | `backend.route.enabled=true` (default), `frontend.route.enabled=true` (default)                           |
| Kubernetes | `backend/frontend.route.enabled=false`, `backend/frontend.ingress.enabled=true`, `ingressClassName=nginx` |

Both backend and frontend have independent `route` and `ingress` settings — set
them in pairs.

Hostnames are derived from the release name, `global.hostPrefix` and `global.domain`. The
release name's leading `soba` is swapped for `global.hostPrefix` (default `submit`), so release
`soba-dev` serves at `submit-dev`; object names keep the release name. `global.hostBase` sets the
first label outright instead: prod uses `submit`, for `submit.<domain>` and `submit-api.<domain>`.

- **Frontend:** one host for every `frontend.apps` entry, `<host base>.<domain>`
  (e.g. `submit-dev.apps.gov.bc.ca`), with each app at its own `routePath`
  (`/designer`, `/forms`). Pin it with `frontend.host` (PR deployments point at the dev host).
- **Backend API:** `<host base>-api.<domain>` (e.g. `submit-pr-42-api.apps.gov.bc.ca`),
  served under `backend.basePath` (e.g. `/chefs`).

Each `frontend.apps` entry renders its own Deployment/Service/Route/ConfigMap, differing by
`featuresAllowed` (the mode) and `routePath` (the URL). They share an image repository, but
the tag carries the app name: Next bakes `basePath` at build time, so each path needs its own
image. The backend `CORS_ORIGIN` defaults to the shared frontend origin plus `https://<host>` for
each `frontend.externalHosts` entry: hosts that serve the apps from outside the chart, such as the
API gateway or a vanity domain (each environment's values file lists them; PRs use dev's). Pages
loaded there still call the backend's Route, so they need that origin. Set
`backend.config.corsOrigin` to override.

### Route annotations

HAProxy is tuned through Route annotations. Most take the `haproxy.router.openshift.io/` prefix (`timeout`, `balance`, `hsts_header`, `disable_cookies`, `rate-limit-connections`); cookie naming is `router.openshift.io/cookie_name`. A mistyped key is ignored silently.

| Value                                    | Applies to                        |
| ---------------------------------------- | --------------------------------- |
| `backend.route.annotations`              | the API Route and every extraPath |
| `backend.route.extraPaths[].annotations` | one API path                      |
| `frontend.route.annotations`             | every frontend app's Route        |
| `frontend.apps.<name>.route.annotations` | one app                           |

The narrower map wins on conflict. Values are rendered quoted, so `true` and `120` are safe to write unquoted.

```yaml
frontend:
  route:
    annotations:
      haproxy.router.openshift.io/hsts_header: max-age=31536000;includeSubDomains
  apps:
    forms:
      route:
        annotations:
          haproxy.router.openshift.io/timeout: "180s"
```

`timeout` is inactivity, not total duration: a streaming upload does not trip it, a request going quiet while the backend works does.

#### extraPaths

One Route means one timeout for the whole API. `extraPaths` adds Routes on the same host scoped to a path, each its own HAProxy backend, matched longest path first with the base Route as the catch-all.

```yaml
backend:
  route:
    annotations:
      haproxy.router.openshift.io/timeout: "60s"
    extraPaths:
      - name: files-api
        path: /api/v1/files
        annotations:
          haproxy.router.openshift.io/timeout: "300s"
      - name: templates
        path: /api/v1/templates
        annotations:
          haproxy.router.openshift.io/timeout: "300s"
      - name: print-upload
        path: /api/v1/design/print-upload
        annotations:
          haproxy.router.openshift.io/timeout: "300s"
```

That is what the chart ships: uploads at 300s on the file, template and print-upload paths, everything else at 60s. An upload writes nothing back until clamd finishes scanning (`clamav.timeoutMs`, 60s), so the router's 30s default would 504 a clean upload.

Matching is by whole segment and prefix only — `/api/v1/files` does not capture
`/api/v1/filestore`, and there is no suffix match. Document generation cannot be scoped this way: it sits at `/api/v1/{submit,design}/submissions/:id/print`, and the only prefix reaching it would swallow ordinary submission reads and writes. It is a synchronous call to CDOGS, so the base timeout has to cover it. Print with an uploaded template scans the upload before that call, so it has its own prefix, `/api/v1/design/print-upload`.

`name` and `path` are required. `name` becomes the Route name and the `app.kubernetes.io/component` label, so it must be lowercase DNS-1123 and short enough to keep that label under 63 characters; duplicates are refused. `path` must start with `/` and needs `edge` or `reencrypt` termination, as `passthrough` cannot match on path. Host, Service and TLS come from the base Route. Each rule fails the render naming the entry.

## Secrets Management

Secrets use a **generate-once, keep-forever** strategy:

1. On first install, if no values are provided for passwords/JWT secrets, the chart
   generates random values (`randAlphaNum`) and stores them in Kubernetes Secrets.
2. On subsequent upgrades, the chart uses `lookup` to find the existing Secret and
   **preserves its data** — even if you don't pass the password again.
3. Secrets are annotated with `helm.sh/resource-policy: keep`, so `helm uninstall`
   does **not** delete them.

This prevents accidental credential rotation on upgrades and protects secrets from
being lost on uninstall.

### Managed secrets

| Secret              | Contents                                                |
| ------------------- | ------------------------------------------------------- |
| `<fullname>-db`     | `DATABASE_URL` or `DB_PASSWORD`                         |
| `<fullname>-formio` | Form.io admin email/password, JWT secret, `NODE_CONFIG` |

## Environment Value Files

| File               | Purpose        | Replicas    | Form.io  | MongoDB        |
| ------------------ | -------------- | ----------- | -------- | -------------- |
| `values.yaml`      | Base defaults  | 1           | Internal | Internal       |
| `values-pr.yaml`   | PR review apps | 1           | Dev's    | None           |
| `values-dev.yaml`  | Development    | 1           | Internal | Internal       |
| `values-test.yaml` | Test / UAT     | 2           | Internal | Internal (2Gi) |
| `values-prod.yaml` | Production     | 3 (HPA 3–6) | External | External       |

## Examples

### PR review environment (OpenShift)

```bash
helm upgrade --install pr-42 ./deployments/helm/soba \
  -f deployments/helm/soba/values-pr.yaml \
  --set global.domain=apps.gov.bc.ca \
  --set backend.image.tag=pr-42 \
  --set frontend.image.tag=pr-42 \
  --set database.host=soba-db-postgresql \
  --set database.password=secret
```

### Development environment (OpenShift)

```bash
helm upgrade --install dev ./deployments/helm/soba \
  -f deployments/helm/soba/values-dev.yaml \
  --set global.domain=apps.gov.bc.ca \
  --set backend.image.tag=main \
  --set frontend.image.tag=main \
  --set database.host=soba-db-postgresql \
  --set database.password=secret
```

### Production (OpenShift)

```bash
helm upgrade --install prod ./deployments/helm/soba \
  -f deployments/helm/soba/values-prod.yaml \
  --set global.domain=apps.gov.bc.ca \
  --set database.uri="postgresql://user:pass@managed-pg:5432/soba" \
  --set backend.image.tag=v1.2.3 \
  --set frontend.image.tag=v1.2.3
```

### Disable migration (e.g. when running migrations in a separate CI step)

```bash
helm upgrade --install my-soba ./deployments/helm/soba \
  --set backend.migration.enabled=false \
  ...
```

## Cleanup

### Standard uninstall

```bash
helm uninstall my-release
```

This removes all resources **except** Secrets and PVCs (retained by the `keep`
resource policy).

### Full purge (including retained Secrets and PVCs)

Option 1 — Deploy with `forceCleanup` first, then uninstall:

```bash
helm upgrade my-release ./deployments/helm/soba \
  --set global.forceCleanup=true \
  --reuse-values

helm uninstall my-release
```

Option 2 — Uninstall, then delete retained resources by label:

```bash
helm uninstall my-release
kubectl delete secret,pvc -l app.kubernetes.io/instance=my-release
```

### What `forceCleanup` does

When `global.forceCleanup=true`, the `helm.sh/resource-policy: keep` annotation is
removed from Secrets and PVCs. This allows `helm uninstall` to delete them normally.

| `forceCleanup`    | `helm uninstall` behaviour                        |
| ----------------- | ------------------------------------------------- |
| `false` (default) | Secrets and PVCs are **retained**                 |
| `true`            | Secrets and PVCs are **deleted** with the release |

### Credential issuer

| Value                                                             | Purpose                                                             |
| ----------------------------------------------------------------- | ------------------------------------------------------------------- |
| `backend.config.credentialIssuerDefaultCode`                      | `credential-issuer-noop` (default) or `aps-credential-issuer-v3`    |
| `backend.credentialIssuer.apsCredentialIssuerV3.apiBaseUrl`       | Directory API URL including `/ds/api/v3`                            |
| `backend.credentialIssuer.apsCredentialIssuerV3.gatewayId`        | Gateway ID; required with APS                                       |
| `backend.credentialIssuer.apsCredentialIssuerV3.environmentAppId` | Product environment appId, not the product appId; required with APS |
| `backend.credentialIssuer.apsCredentialIssuerV3.tokenUrl`         | Service-account token endpoint                                      |
| `backend.credentialIssuer.apsCredentialIssuerV3.timeoutMs`        | Shared operation deadline in milliseconds                           |

When APS is selected with Vault enabled, the backend sources only `PLUGIN_APS_CREDENTIAL_ISSUER_V3_CLIENT_ID`
and `PLUGIN_APS_CREDENTIAL_ISSUER_V3_CLIENT_SECRET` from Vault. A missing key keeps the backend pod
from starting. See [credential issuer](../../../docs/credential-issuer.md)
for permissions, readiness limitations, and lifecycle behavior.

The dev, PR, test, UAT and prod values files each declare their own issuer configuration, including
the gateway ID and product environment appId. They use `https://api.gov.bc.ca/ds/api/v3` for the
Directory API and `https://authz.apps.gov.bc.ca/auth/realms/aps/protocol/openid-connect/token` for
service-account tokens. The gateway service's public route is the URL consumers call; it is not the
Directory API URL.

Dev, PR, test, UAT and prod run `aps-credential-issuer-v3` with `backend.features.api-keys` on.
PRs have their own gateway and product environment, set in `values-pr.yaml`, and their own Vault
secret, selected by the GitHub `pr` environment's `VAULT_SECRET_PATH`, which holds the issuer
account for the PR gateway. The gateway job publishes to the gateway and admits the appId in the
deployed backend's ConfigMap. PR Close removes the routes from the gateway in `values-pr.yaml`. APS
consumers remain after the PR closes. Follow
[Obtain the product environment appId](../../../docs/credential-issuer.md#obtain-the-product-environment-appid)
to look up the appId for a deployment's gateway.

Before selecting `aps-credential-issuer-v3` for an environment, set the gateway ID and appId in its
values file and add `PLUGIN_APS_CREDENTIAL_ISSUER_V3_CLIENT_ID` and
`PLUGIN_APS_CREDENTIAL_ISSUER_V3_CLIENT_SECRET` to its Vault secret. The service account needs
`CredentialIssuer.Generate` on that environment's gateway. The base chart retains the no-op default.

### Integration API gateway

| Value                                      | Environment variable                  | Purpose                                                                                                             |
| ------------------------------------------ | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `backend.service.integrationPort`          | `INTEGRATION_PORT`                    | Integration API listener (default 4001); the Route and router NetworkPolicy cover only `backend.service.port`       |
| `backend.integrationGateway.issuer`        | `INTEGRATION_GATEWAY_ISSUER`          | APS upstream JWT issuer                                                                                             |
| `backend.integrationGateway.jwksUri`       | `INTEGRATION_GATEWAY_JWKS_URI`        | APS upstream JWT signing keys                                                                                       |
| `backend.integrationGateway.audience`      | `INTEGRATION_GATEWAY_AUDIENCE`        | The protected Kong service name; defaults to `<release>-integrations-v2`                                            |
| `backend.integrationGateway.clientIdClaim` | `INTEGRATION_GATEWAY_CLIENT_ID_CLAIM` | `consumername` (default) or `consumerid`                                                                            |
| `backend.integrationGateway.publicUrl`     | `INTEGRATION_API_PUBLIC_URL`          | Gateway URL consumers call; the published spec's server, shown with API keys. The gateway job publishes on its host |

These values are rendered as templates: `values-pr.yaml` builds its `publicUrl` from
`global.prNumber`. Empty issuer, JWKS URI or audience leaves integration authentication off: `/me`
returns 503. The dev, PR, test, UAT and prod values files set the issuer, JWKS URI and `publicUrl`. See
[the gateway README](../../gateway/README.md) for the gateway side and
[the integration API README](../../../backend/src/integration/README.md) for the backend.
