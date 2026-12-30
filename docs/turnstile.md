# Turnstile for submission opens

Turnstile is disabled by default. PR, dev and test environments enable it with Cloudflare test keys.

When enabled, `GET /submit/forms/:formId` returns `turnstile: { siteKey }` for protected callers and `turnstile: null` otherwise. The frontend waits for the first successful widget callback before displaying the protected form. Token refreshes leave the form mounted to preserve answers. The widget uses action `soba_open` and the lower-case form ID as `cData`. Send its token as `turnstileToken` in the JSON body of `POST /submit/submissions` on first upload, save or submit.

The API replays a recorded open before verification. For a new open it checks form access, verifies the token with Cloudflare and records a digest in the submission transaction. A duplicate digest rolls back the open. Every ten minutes a cleanup task deletes up to 10,000 records expired for at least five minutes.

## Helm deployment

The chart builds the hostname list from the frontend host and `frontend.externalHosts`. Register these page hosts on a Managed widget for each environment, including the API gateway and any vanity domains.

1. Store `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` at `vault.secretPath`.
2. Set `backend.features.turnstile` to `"enabled"`. Leave `backend.turnstile.testKeys` false. Only enabled deployments using real keys require both Vault fields.
3. Deploy and check anonymous submission on each page host. Signed-in users are exempt by default. Override the provider list or timeout with `backend.turnstile.protectedProviders` and `backend.turnstile.verifyTimeoutMs`.
4. To disable verification, set `backend.features.turnstile` to `"disabled"` and redeploy. A blank value leaves the database status unchanged.

PR, dev and test environments set `backend.turnstile.testKeys` to true. The chart supplies the published test pair through the ConfigMap and omits the Vault injection.

## Local configuration

Run `pnpm db:migrate` first. Set these variables in the backend environment. After changing the feature status, run `pnpm db:seed` and restart the backend. To turn verification off, explicitly set the status to `disabled`, seed again and restart.

| Variable | Value |
| --- | --- |
| FEATURE_TURNSTILE_STATUS | `disabled` or `enabled` |
| TURNSTILE_SITE_KEY | Public widget key |
| TURNSTILE_SECRET_KEY | Private Siteverify key. Keep real keys out of source control. |
| TURNSTILE_HOSTNAMES | Comma-separated page hosts including gateway hosts, without schemes or ports. Each entry includes its subdomains. |
| TURNSTILE_PROTECTED_PROVIDERS | Comma-separated identity providers. Defaults to `public` for anonymous callers. |
| TURNSTILE_VERIFY_TIMEOUT_MS | Defaults to 5000 |
| TURNSTILE_ALLOW_TEST_KEYS | Defaults to false. Test secrets require development mode or explicit opt-in. |

For a local API check, use the [Cloudflare test keys](https://developers.cloudflare.com/turnstile/troubleshooting/testing/) in `backend/.env.example` and send `XXXX.DUMMY.TOKEN.XXXX` on a new open. Test secrets skip hostname, action and form checks. Never use them in a live environment.

A missing or already spent token returns 403 `turnstile_required`. A rejected challenge returns 403 `turnstile_failed`. Missing configuration or an unreachable verification service returns 503 `turnstile_unavailable`. Use a fresh submission ID for each negative check so the replay handler does not return a previous success.

## Playwright

Run `npm test -- --project=turnstile` from `integration/playwright` against a deployment using the always-pass test keys. Set `DEP_ENV` to the PR number, `dev` or `test`. A nonempty `BASE_URL` overrides this selection. The staff setup needs `KEYCLOAK_USERNAME`, `KEYCLOAK_PASSWORD` and `MFA_CODE` in the environment or the integration project's local `.env`.

The suite publishes a temporary public form, uses fresh anonymous browser contexts and deletes the form during teardown. It also checks the signed-in path with the staff session. Keep Turnstile enabled for these tests.

For the split VS Code setup, run the designer on port 3101 and forms on port 3100 with the local backend on port 4000. Set `BASE_URL=http://localhost:3101/designer/en` in `integration/playwright/.env`. The suite follows the published share link to the forms app. When both the form and API use loopback addresses, Playwright substitutes Cloudflare’s visible always-pass site key for the forced-interaction test key in the anonymous form response. The backend still verifies the token, and manual browsers keep the configured widget.
