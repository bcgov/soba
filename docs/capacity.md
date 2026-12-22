# Backend capacity

What one backend pod holds at its memory limit, and how to measure it again. Measure again when the
pod's memory limit, its heap share, the upload cap or the submit limits change.

| Setting                                     | Value |
| ------------------------------------------- | ----- |
| `backend.nodeOptions`, the heap's share     | 65%   |
| `backend.storage.filesMaxConcurrentUploads` | 10    |
| `backend.storage.filesMaxFileSizeMb`        | 10    |
| `backend.config.submitJsonBodyLimit`        | 1mb   |

The target is a peak `rss` of at most 85% of the pod's memory limit: 870 MB of 1Gi.

## Submit limits

Anyone can submit to a public form, so a submit's JSON body has three limits. Only the size has a
setting; the others are in `backend/src/core/middleware/jsonShape.ts`.

| Limit  | Value     | What it bounds                                                       |
| ------ | --------- | -------------------------------------------------------------------- |
| size   | 1 MB      | what each submit in flight holds in memory                           |
| values | 30,000    | heap that size does not show, and the time Form.io takes over a body |
| depth  | 64 levels | recursion in the code that stores or prints the answers              |

A value is one field or list item, at any level. The size and values are set from the submissions in
CHEFS 1, and may change as forms here grow. A form with ten signatures and a 50-row, 5-column data grid
is 0.35 MB and about 320 values.

## Memory log

Each backend process logs a `Memory` line at startup and once a minute, whatever `LOG_LEVEL` is. The
figures are in MB and carry nothing about requests.

| Field          | Meaning                                                            |
| -------------- | ------------------------------------------------------------------ |
| `rss`          | all the memory the process holds; the pod's limit applies to this  |
| `rssPeak`      | the highest `rss` since the process started, between lines as well |
| `heapUsed`     | JavaScript objects                                                 |
| `heapTotal`    | memory reserved for the heap                                       |
| `heapLimit`    | the most the heap may grow to, a little over the configured share  |
| `external`     | memory outside the heap that objects refer to                      |
| `arrayBuffers` | the part of `external` in buffers, such as file bytes              |

```bash
oc logs -l app.kubernetes.io/instance=<release>,app.kubernetes.io/component=backend \
  -c backend --tail=-1 --prefix | grep '"component":"memory"'
```

## Load test

`scripts/load/submit-load.mjs` sends anonymous uploads, submits, or both, to a form open to the
public. Each upload has its own submission and is deleted afterwards. The submissions stay, so run it
on a review environment or a local stack.

A review environment shares dev's Form.io and ClamAV. Run only uploads there: 50 submits at once keep
Form.io too busy to answer its liveness probe, and OpenShift restarts it for everyone on dev. Run
submits on a local stack. Uploads on dev are slow during the test.

1. Publish a form with a data grid and open it to the public. Its id is in its address, after
   `/build/` in the designer. The default answers fit the dev data form described as "Generated
   nested form"; for another form, pass one row of its own as
   `--answers '{"<grid key>":[{"<field key>":"text"}]}'`.
2. Run one backend pod at the size to measure, with its rate limits out of the way: every request
   comes from one address.

   ```bash
   oc set resources deploy/<release>-backend -c backend --limits=cpu=1,memory=1Gi
   oc set env deploy/<release>-backend RATE_LIMIT_MAX=1000000 RATE_LIMIT_API_MAX=1000000
   oc rollout status deploy/<release>-backend
   ```

3. Run the script from a pod in the release's namespace, so the network does not hold the load back.
   The labels let it through the release's NetworkPolicy.

   ```bash
   oc run load-test --rm -i --restart=Never --image=mirror.gcr.io/library/node:24-alpine \
     --labels=app.kubernetes.io/name=soba,app.kubernetes.io/instance=<release> -- \
     node --input-type=module - --base-url http://<release>-backend:4000/chefs --form <form id> \
     --mode uploads --seconds 60 < scripts/load/submit-load.mjs
   ```

4. Wait for the next `Memory` line, then read its `rssPeak` and the pod's restarts. Restart the pod
   before another run: `rssPeak` only rises.
5. Put the pod back as the chart has it, before the next deploy. These are the review environment's
   limits.

   ```bash
   oc set resources deploy/<release>-backend -c backend --limits=cpu=100m,memory=256Mi
   oc set env deploy/<release>-backend RATE_LIMIT_MAX- RATE_LIMIT_API_MAX-
   ```

A pass is a peak within the target, no restarts, and no failures other than uploads refused with
`503 upload_busy`.

Form.io validates one submit at a time, so it sets the pace of submits. Its time grows with the rows
of a data grid more than with the size. Answers queue there, held in the backend's memory, and fail
once they wait past `PLUGIN_FORMIO_V5_TIMEOUT_MS`.

The script repeats one row up to `--answers-mb`. The default row reaches 30,000 values at 0.72 MB, so
larger answers need a longer row in `--answers`.

## Results

### 2026-12-14, local containers

The same containers as on 2026-12-13, on the build that added the submit limits. 50 submits at once,
alone or with 50 uploads of 10 MB, for three minutes each. Each answer is rows of 2 fields, one of
them long text. No restarts.

| Answers | Load    | Uploads stored | Submits | Failed | Peak `rss`   | Highest `heapUsed` | Highest `external` |
| ------- | ------- | -------------- | ------- | ------ | ------------ | ------------------ | ------------------ |
| 0.36 MB | submits |                | 1884    | 0      | 314 MB (31%) | 130 MB             | 20 MB              |
| 0.36 MB | both    | 291            | 1534    | 0      | 347 MB (34%) | 144 MB             | 26 MB              |
| 0.98 MB | submits |                | 1346    | 0      | 552 MB (54%) | 196 MB             | 38 MB              |
| 0.98 MB | both    | 327            | 689     | 0      | 548 MB (54%) | 224 MB             | 67 MB              |

Bodies at the limits, with the uploads, for 40 seconds each:

| 50 submits at once          | Outcome                  |
| --------------------------- | ------------------------ |
| 1 MB of text in one field   | peak 755 MB, none failed |
| 1 MB across 29,900 fields   | peak 779 MB, none failed |
| 1 MB, over the values limit | peak 474 MB, all refused |

A data grid of 2,950 rows and 9 columns, 0.8 MB, took 1.4 seconds to submit alone. Ten at once took a
median of 3.8 seconds, and none failed.

### 2026-12-13, review environment

PR 351's backend pod at 1 CPU and 1Gi, on `fddf333d` with the settings above, with dev's Form.io and
ClamAV and `storage-local`. The load came from a pod in the same namespace, 50 at once, uploads of
10 MB and submits of 0.1 MB. The two were not run together.

| Load    | Length | Succeeded | Refused as busy | Failed | Peak `rss`           |
| ------- | ------ | --------- | --------------- | ------ | -------------------- |
| submits | 180 s  | 1088      |                 | 186    | 265 MB (26%)         |
| uploads | 60 s   | 45        | 7736            | 0      | 265 MB (26%) or less |

The backend did not restart. The submits failed as both of dev's Form.io pods missed their liveness
probe, which allows one second, and were restarted.

### 2026-12-13, local containers

One backend container of 1 CPU and 1 GB, on `cd3937f1` with the settings above. Postgres, S3
storage, and Form.io and ClamAV at 1 CPU each ran beside it. 50 uploads of 10 MB, 50 submits of
0.1 MB, or both at once, for three minutes each. No restarts, and nothing failed other than uploads
refused as busy.

| Load    | Uploads stored | Uploads refused | Submits | Peak `rss`   | Highest `heapUsed` | Highest `external` |
| ------- | -------------- | --------------- | ------- | ------------ | ------------------ | ------------------ |
| uploads | 291            | 33572           |         | 287 MB (28%) | 88 MB              | 30 MB              |
| submits |                |                 | 1015    | 243 MB (24%) | 90 MB              | 9 MB               |
| both    | 339            | 29575           | 896     | 334 MB (33%) | 100 MB             | 59 MB              |

`rssPeak` is exact; the heap and external figures are the highest of the lines logged once a minute.

Overloaded with large JSON bodies alone, two or three runs each:

| Heap share | 256 MB              | 512 MB              | 1 GB                          |
| ---------- | ------------------- | ------------------- | ----------------------------- |
| 65%        | exited, logging why | exited, logging why | exited, logging why           |
| 75%        | not run             | not run             | one held, one killed silently |
| none set   | killed silently     | exited, logging why | exited, logging why           |
