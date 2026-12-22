# SOBA JMeter load tests

Use [Chefs-Public.jmx](Chefs-Public.jmx) for published public forms and
[Chefs.jmx](Chefs.jmx) for protected forms. Both plans use the API requests in
[Chefs-Submission.jmx](Chefs-Submission.jmx). Keep the three plans in the same
folder.

Install Apache JMeter and a compatible Java runtime. Add JMeter's `bin`
directory to your `PATH` so PowerShell can find `jmeter.bat`. Run the examples
from the repository's `jmeter` folder unless otherwise noted.

Every row in [test-load-500.csv](test-load-500.csv) uploads a DOCX or PPTX file.
Enable the files feature and use a published form with a `bcgov-file` component
that accepts both types. For answers only, use [test-load-10.csv](test-load-10.csv)
and limit the run to 10 submissions.

## Public forms

The public plan defaults to the SOBA test API at
`submit-test-api.apps.gold.devops.gov.bc.ca`. It sends anonymous API requests
and requires no Playwright setup.

Before running the commands below, create
`jmeter/.env.soba-jmeter-public.properties`. The `-q` option loads this file
for the API host and form ID. The file is Git-ignored, so each developer
creates a local copy. Replace the placeholder with the ID of a published
public form in the test environment.

```properties
api_host=submit-test-api.apps.gold.devops.gov.bc.ca
form_id=YOUR_PUBLIC_FORM_UUID
```

Choose an answer file whose keys match the form. You can also pass the form ID
directly with `-Jform_id=YOUR_PUBLIC_FORM_UUID` when running without the
properties file.

### One submission

```powershell
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
jmeter.bat -n -t '.\Chefs-Public.jmx' -q '.\.env.soba-jmeter-public.properties' '-Jdata_file=test-load-500.csv' -l ".\public-results-$stamp.jtl" -e -o ".\public-report-$stamp"
```

### 100 submissions

```powershell
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
jmeter.bat -n -t '.\Chefs-Public.jmx' -q '.\.env.soba-jmeter-public.properties' '-Jdata_file=test-load-500.csv' -Jthreads=10 -Jloops=10 -l ".\public-results-$stamp.jtl" -e -o ".\public-report-$stamp"
```

## Protected forms

Create a private `jmeter/.env.soba-jmeter-protected.properties` file. For the test
environment, use the values below and replace the form UUID.

```properties
api_host=submit-test-api.apps.gold.devops.gov.bc.ca
playwright_base_url=https://submit-test.apps.gold.devops.gov.bc.ca/designer/en
form_id=YOUR_PUBLISHED_FORM_UUID
playwright_login=true
```

For automatic login, install Node.js 22.18 or later, put Node on `PATH`, and
install the integration test dependencies and Playwright Chromium. Follow the
[Playwright setup instructions](../integration/README.md#local-setup) and set
`KEYCLOAK_USERNAME`, `KEYCLOAK_PASSWORD`, and `MFA_CODE` in the environment or
`integration/playwright/.env`. Use the frontend URL that matches the API and
supports the IDIR MFA sign-in flow.

With `playwright_login=true`, JMeter runs
[playwright-login.cjs](playwright-login.cjs) once. It captures the bearer token
from the browser's successful `GET /me` request and shares it across both
submission requests and all load threads. A failed login stops the run before
submissions. Keep the run within the token's Keycloak lifetime.

To use an existing bearer token, set `playwright_login=false` and
`access_token` in your private JMeter properties file. Load the file with `-q`
or configure the variables locally in the JMeter UI. Automatic login takes
precedence when enabled. Keep credentials and tokens out of Git.

### 100 submissions

```powershell
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
jmeter.bat -n -t '.\Chefs.jmx' -q '.\.env.soba-jmeter-protected.properties' '-Jdata_file=test-load-500.csv' -Jthreads=10 -Jloops=10 -l ".\protected-results-$stamp.jtl" -e -o ".\protected-report-$stamp"
```

For a smoke test, use `-Jthreads=1 -Jloops=1`.

### PR environment example

For a PR deployment, supply its API host and corresponding frontend URL. This
example uses the older PR 279 host names. Use the URLs for your deployment and
replace the answer file placeholder with an absolute path to your JSON file.

```properties
api_host=soba-pr-279-api.apps.gold.devops.gov.bc.ca
playwright_base_url=https://soba-dev.apps.gold.devops.gov.bc.ca/designer-279/en
form_id=YOUR_PUBLISHED_FORM_UUID
data_file=PATH_TO_ANSWERS_JSON
```

Save the properties in `jmeter/.env.soba-jmeter-protected.properties` and run
the smoke test from the repository root in PowerShell.

```powershell
jmeter.bat -n -t '.\jmeter\Chefs.jmx' -q '.\jmeter\.env.soba-jmeter-protected.properties' -Jplaywright_login=true -Jthreads=1 -Jloops=1 -l '.\soba-results.jtl'
```

The older `soba-test-api.apps.gold.devops.gov.bc.ca` default in `Chefs.jmx`
corresponds to `https://soba-test.apps.gold.devops.gov.bc.ca/designer/en`.

## JMeter settings

Configure the test plan's user variables, load a properties file with `-q`, or
pass `-Jname=value` flags.

| Setting | Purpose |
| --- | --- |
| `api_host` | API hostname without the protocol or path. The public plan defaults to `submit-test-api.apps.gold.devops.gov.bc.ca` and `Chefs.jmx` defaults to `soba-test-api.apps.gold.devops.gov.bc.ca`. Set the host explicitly in protected runs. |
| `api_protocol` | Defaults to `https`. Use `http` for a local HTTP backend. |
| `api_port` | Empty by default. Use `4000` for the local backend when applicable. |
| `api_base_path` | Defaults to `/chefs/api/v1`. Omit the trailing slash. |
| `form_id` | Required UUID of a published form in the selected environment. |
| `access_token` | Existing SOBA bearer token for the protected plan when automatic login is disabled. |
| `playwright_login` | Enables automatic login in `Chefs.jmx`. Defaults to `false`. |
| `playwright_base_url` | Full frontend sign-in URL for the protected plan. Falls back to `BASE_URL` in the environment or Playwright `.env`. |
| `data_file` | Optional UTF-8 JSON or CSV answer file. The plan uses its built-in answers when this is omitted. |
| `threads` | Concurrent users. Defaults to 1 for public forms and 10 for `Chefs.jmx`. |
| `loops` | Iterations per thread. Defaults to 1 in both plans. |
| `ramp_seconds` | Time over which JMeter starts the threads. Defaults to 10 seconds. |

## Answer files

Use an absolute path to a JSON object to reuse the same answers in every
submission. Use a CSV with an `answers_json` header and one JSON object per row
to vary the answers. Relative CSV paths resolve from the plan folder.

A CSV can also include an `upload_file` column after `answers_json`. Each
nonempty value is a DOCX or PPTX fixture path relative to the plan folder.
Use a published form with a `bcgov-file` component that accepts the fixture
types. With the files feature enabled, JMeter opens the submission, uploads
the fixture, and includes the returned attachment in the submitted answers.

[test-load-500.csv](test-load-500.csv) contains 500 sample rows. Each iteration
reads the next available row across all threads. Rows are used once per run.
Set `-Jthreads=10 -Jloops=10` to attempt 100 submissions. Use answer keys from
the form's published version. A successful response alone does not confirm
that a mismatched key populated a field.

## Requests and results

JMeter sends `POST /submit/submissions` to open the submission, extracts
`headRevisionId`, and sends `POST /submit/submissions/{id}/submit` with
`data`, `revisionId`, and `baseRevisionId`. The plan generates the submission
and revision UUIDv7 values per iteration. SOBA assigns the form version,
audit fields, and confirmation code.

The assertions require a submitted record with a current revision. A request
or assertion failure stops that thread. The Graphite listener in `Chefs.jmx`
is disabled.

The run commands save a `.jtl` results file and an HTML dashboard. Open
`index.html` inside the generated report folder. To see the latest public
result in PowerShell, run the command below. Change the filter to
`protected-results-*.jtl` for the protected plan.

```powershell
Import-Csv (Get-ChildItem public-results-*.jtl | Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName |
    Format-Table label, responseCode, success, elapsed
```

The `elapsed` column is in milliseconds. A successful submission has two
successful samples, one to open it and one to submit its answers.

### Submission counts

Run this from the repository's `jmeter` folder to summarize the latest
public or protected run.

```powershell
$run = Get-ChildItem -File -Filter '*.jtl' |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1
$rows = Import-Csv -LiteralPath $run.FullName
$submitted = @($rows | Where-Object label -eq 'SOBA submit form answers')
[pscustomobject]@{
    Run        = $run.Name
    Attempted  = $submitted.Count
    Successful = @($submitted | Where-Object success -eq 'true').Count
    Failed     = @($submitted | Where-Object success -eq 'false').Count
    OpenFailed = @($rows | Where-Object { $_.label -eq 'SOBA open submission' -and $_.success -eq 'false' }).Count
}
```

`Attempted` counts requests that tried to submit answers. `OpenFailed` counts
submissions that failed to open, so their answers were never sent.
