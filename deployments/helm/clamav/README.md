# clamav

![Version: 1.3.0](https://img.shields.io/badge/Version-1.3.0-informational?style=flat-square) ![Type: application](https://img.shields.io/badge/Type-application-informational?style=flat-square) ![AppVersion: 1.4.6](https://img.shields.io/badge/AppVersion-1.4.6-informational?style=flat-square)

Chart for deploying a Clam AV on kubernetes

## Maintainers

| Name   | Email | Url                               |
| ------ | ----- | --------------------------------- |
| BC Gov |       | <https://github.com/bcgov/clamav> |

## Requirements

Kubernetes: `>= 1.18.0`

## Values

| Key                                               | Type   | Default                                                                                  | Description                                                                                                                  |
| ------------------------------------------------- | ------ | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| clamav.freshclam.mirrors                          | list   | `["https://clamav-mirror.apps.silver.devops.gov.bc.ca"]`                                 | A list of clamav mirrors to be used by the clamav service. By default, use the ClamAV Mirror provided in OCP4 Silver cluster |
| clamav.freshclam.resources                        | object | `{"limits":{"cpu":"50m","memory":"256Mi"},"requests":{"cpu":"10m","memory":"256Mi"}}`    | The resource requests and limits for the updater container                                                                   |
| clamav.freshclam.updateHoursUtc                   | list   | `[10,11,12]`                                                                             | The hours, in UTC, when the updater looks for new signatures, which clamd then loads. 10 to 12 is 3 to 6 am Pacific          |
| clamav.image                                      | string | `"ghcr.io/bcgov/chefs-clamav"`                                                           | The clamav docker image                                                                                                      |
| clamav.imagePullPolicy                            | string | `"IfNotPresent"`                                                                         | IfNotPresent                                                                                                                 |
| clamav.limits.connectionQueueLength               | int    | `100`                                                                                    | Maximum length the queue of pending connections may grow to                                                                  |
| clamav.limits.maxThreads                          | int    | `4`                                                                                      | Maximum number of threads running at the same time.                                                                          |
| clamav.limits.scanSize                            | int    | `250`                                                                                    | The most clamd reads of one upload, unpacked, in MB. Keep above FILES_MAX_FILE_SIZE_MB and TEMPLATES_MAX_FILE_SIZE_MB        |
| clamav.limits.sendBufTimeout                      | int    | `500`                                                                                    |                                                                                                                              |
| clamav.replicaCount                               | int    | `1`                                                                                      |                                                                                                                              |
| clamav.resources                                  | object | `{"limits":{"cpu":"450m","memory":"2048Mi"},"requests":{"cpu":"90m","memory":"2048Mi"}}` | The resource requests and limits for the clamav service                                                                      |
| clamav.tag                                        | string | `"sha-7855e41"`                                                                          | The clamav image tag (ClamAV 1.4.6), pinned to a sha tag so every pod runs the same build                                    |
| containerSecurityContext.allowPrivilegeEscalation | bool   | `false`                                                                                  |                                                                                                                              |
| containerSecurityContext.capabilities.drop[0]     | string | `"ALL"`                                                                                  |                                                                                                                              |
| containerSecurityContext.enabled                  | bool   | `true`                                                                                   |                                                                                                                              |
| containerSecurityContext.runAsNonRoot             | bool   | `true`                                                                                   |                                                                                                                              |
| containerSecurityContext.seccompProfile.type      | string | `"RuntimeDefault"`                                                                       |                                                                                                                              |
| fullnameOverride                                  | string | `""`                                                                                     | override the full name of the clamav chart                                                                                   |
| nameOverride                                      | string | `""`                                                                                     | override the name of the clamav chart                                                                                        |
| pdb.create                                        | bool   | `false`                                                                                  |                                                                                                                              |
| pdb.maxUnavailable                                | string | `""`                                                                                     |                                                                                                                              |
| pdb.minAvailable                                  | int    | `1`                                                                                      |                                                                                                                              |
| podSecurityContext.enabled                        | bool   | `true`                                                                                   |                                                                                                                              |
| podSecurityContext.seccompProfile.type            | string | `"RuntimeDefault"`                                                                       |                                                                                                                              |
| service.port                                      | int    | `3310`                                                                                   | The port to be used by the clamav service                                                                                    |

---

Autogenerated from chart metadata using [helm-docs v1.13.1](https://github.com/norwoodj/helm-docs/releases/v1.13.1)

## Additional Changes

| Key        | Type | Default | Description                                                            |
| ---------- | ---- | ------- | --------------------------------------------------------------------- |
| nsp.create | bool | `true`  | Create a NetworkPolicy allowing clamd ingress (3310) from same namespace |
| pdb.create | bool | `false` | Create a PodDisruptionBudget (set `pdb.minAvailable`; use with >1 replica) |

## Deploying

ClamAV runs as its own release, one per namespace — the SOBA backend reaches it via an in-namespace
`clamav` Service (see the `soba.virusScanUsesClamav` gate in the soba chart). `oc` and `helm` are
already installed in the devcontainer, so you can deploy from there.

Grab a login command from the OpenShift console (top-right menu → **Copy login command**), then:

```sh
oc login --token=sha256~xxxxxxxxxxxx --server=https://api.gold.devops.gov.bc.ca:6443
```

Deploy or upgrade into the target namespace. Use the release name `clamav` so the Service is named
`clamav` — that's what the soba chart's default alias (`clamav.<namespace>.svc.cluster.local`) expects.
Run from the repo root:

```sh
# dev — single replica
helm upgrade --install clamav ./deployments/helm/clamav \
  -f ./deployments/helm/clamav/values-dev.yaml -n b82f30-dev

# test — 3 replicas + PodDisruptionBudget
helm upgrade --install clamav ./deployments/helm/clamav \
  -f ./deployments/helm/clamav/values-test.yaml -n b82f30-test

# prod - 3 replicas + PodDisruptionBudget, 3Gi request / 4Gi limit for each pod
helm upgrade --install clamav ./deployments/helm/clamav \
  -f ./deployments/helm/clamav/values-prod.yaml -n b82f30-prod
```

The first start pulls virus definitions and can take a few minutes — watch it come up:

```sh
oc -n b82f30-dev rollout status deploy/clamav
oc -n b82f30-dev logs -l app.kubernetes.io/name=clamav -f   # wait for "Listening daemon"
```

Uninstall with `helm uninstall clamav -n <namespace>`.

## Limits

clamd refuses an upload that goes past one of these limits: `AlertExceedsMax` reports it as
`Heuristics.Limits.Exceeded.*`, and SOBA answers that the file failed the virus scan.

- `clamav.limits.scanSize`, 250 MB, for everything unpacked from one upload. It sets `MaxScanSize`,
  `MaxFileSize` and `StreamMaxLength` together: clamd skips the rest of a zip entry over `MaxFileSize`
  without reporting it, unless `MaxScanSize` is reached too
- clamd's defaults for the rest: 10,000 files in one upload, 16 nested archives, and 2 minutes. SOBA
  stops waiting first, after `clamav.timeoutMs` in its own chart (60 seconds)

250 MB suits uploads of up to 10 MB. Spreadsheets unpack the most, and clamd counts them about twice: a
repetitive one needs about 200 MB at 10 MB, and 500 MB at 25 MB. A higher limit needs more memory in
prod, as clamd holds some unpacked files in memory, for up to `clamav.limits.maxThreads` scans at once.

clamd still answers OK for some content it skips:

- files inside a ZIP64 zip or Office file, which it cannot unpack
  ([clamav#1928](https://github.com/Cisco-Talos/clamav/issues/1928))
- the part of a CAB file past `scanSize`
- the checks it does not run on HTML over 40 MB, scripts over 20 MB, or (`PCREMaxFileSize`) any file
  over 100 MB

## Signatures

Each pod downloads the signatures when it starts. Its `freshclam` container then looks for a new set
every 30 minutes in `clamav.freshclam.updateHoursUtc`. clamd checks for one every 10 minutes and loads it
in the background, so scans carry on. If the mirror is unreachable or a new set fails to load, clamd
keeps the set it has. Restart the pods to load a new set at any other time.

Updates run overnight because a reload holds two sets, about 2Gi. In dev and test that is the `clamav`
container's whole memory limit, so several large files scanned during a reload can get clamd OOM-killed.
It starts again with the new set.

The pod is out of service while its `freshclam` container is down, so a failed update must not stop that
container. After a 403 from the mirror, freshclam waits 24 hours before it asks again.

Check the version and date of the set a pod has loaded:

```sh
oc -n b82f30-dev exec deploy/clamav -c clamav -- sh -c 'echo VERSION | nc localhost 3310'
```

SOBA's `/api/v1/health/ready` adds a message to `virusScanner` when that set is more than 3 days old.
Failed reloads are in clamd's log, and failed updates in the updater's:

```sh
oc -n b82f30-dev logs deploy/clamav -c clamav | grep reload
oc -n b82f30-dev logs deploy/clamav -c freshclam
```
