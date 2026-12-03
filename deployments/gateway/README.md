# APS gateway check

## Protected integration API v2

`integration.template.yaml` renders a separate service for `/chefs/api/integrations/v2` on the
backend's integration port, 4001, with `key-auth`, the Product Environment `acl`, and
`kong-upstream-jwt`. It accepts API keys only in `X-API-KEY`, strips the key before forwarding, and
adds a raw signed token in `GW-JWT`. The public proxy check below is a separate service with no
gateway plugins.

Render locally (does not publish):

```bash
export GATEWAY_ID=gw-93f93
export GATEWAY_QUALIFIER=integrations-soba-dev
export GATEWAY_SERVICE_NAME=soba-dev-integrations-v2
export GATEWAY_HOSTNAME=soba-dev.api.gov.bc.ca
export GATEWAY_ROUTE_PATH=/integrations/v2/
export BACKEND_HOST=soba-dev-backend.your-namespace.svc
export GATEWAY_ENVIRONMENT_APP_ID='<Product-Environment-appId>'
export GATEWAY_JWT_ISSUER=https://aps-jwks-upstream-jwt.api.gov.bc.ca
node deployments/gateway/scripts/generate-gateway-config.mjs --integration --output /tmp/soba-integrations.yaml
```

Use a dedicated qualifier; publishing under the public proxy-check qualifier would replace that
configuration. The Product Environment must use `kong-api-key-acl`, link this service, and its
approved consumers must belong to its appId group. Obtain the appId from the Portal plugin
template or Directory API, not the gateway ID. APS must have upstream signing keys provisioned.

The backend must use the same `GATEWAY_JWT_ISSUER` as `INTEGRATION_GATEWAY_ISSUER`, configure
its `/certs` JWKS URI, and set `INTEGRATION_GATEWAY_AUDIENCE` to exactly `GATEWAY_SERVICE_NAME`.
In Helm, set `backend.integrationGateway.issuer`, `.jwksUri` and `.clientIdClaim`; `.audience`
defaults to `<release>-integrations-v2`. The backend ConfigMap maps these to the environment
variables. An empty issuer or JWKS URI keeps JWT auth disabled. `.publicUrl` is the gateway URL
consumers call; the spec published at `/chefs/api/docs` lists it as the server, and form and
workspace settings show it with API keys.
The APS instance determines the issuer/JWKS endpoints, even for SOBA dev/PR releases. See
`backend/src/integration/README.md` for the endpoint table and signed identity mapping.

All paths on this integration gateway service, including health and OpenAPI, require a valid API
key and ACL membership. At the backend they need no credential; from outside the release, only the
APS NetworkPolicy admits the integration port.
The existing `verify-health.mjs` is for the public proxy check and cannot verify this protected
service without credentials. Live publish and signed-claim mapping checks remain separate steps.

Run the generator and health-check tests with `pnpm run test:gateway`; QA runs them on every PR.

### PR automation

PR Open publishes both the public proxy check and a protected integration service after deploying
the backend. For PR 123 the integration service is `soba-pr-123-integrations-v2`, its qualifier is
`integrations-soba-pr-123`, and its route is `/pr/123/integrations/v2/`. The deployed backend
audience matches the service name, and `values-pr.yaml` sets its `publicUrl` to
`https://soba-pr.api.gov.bc.ca/pr/123/integrations/v2`. PR Close removes both qualifiers under the
same per-release gateway lock. The gateway job checks out the PR source ref so the rendered
configuration matches the deployed feature code.

`values-pr.yaml` sets the PR gateway ID and product environment appId, and the PR Vault secret holds
the issuer account for that gateway. PR Close reads the gateway ID from `values-pr.yaml`. A failed
gateway cleanup does not stop the release being uninstalled, and can be retried after it.

The CI key for automated health checks, `APS_INTEGRATION_HEALTH_API_KEY`, is a secret on the GitHub
environment: a dedicated key approved for that Product Environment, never a GWA management client
secret. It is approved through APS once; the workflow does not issue or rotate it. It need not exist
in the PR database because health verifies the gateway JWT without a credential lookup.

PR Open and the dev, test, UAT and prod workflows set `integration_health_check: false`: they
publish the protected service, keep API key protection enabled, and record manual test URLs
without requiring a CI API key. Set that input to `true` once a CI API key is approved for each
Product Environment. Reusable/manual runs default to `true`.

When enabled, the smoke check requests the integration health URL without a key and requires HTTP 401. It then
uses the CI key and requires HTTP 200 with `gatewayAuthenticated: true`. This proves key-auth, ACL,
v2 routing and backend JWT verification, including the configured issuer and audience. API keys
are passed through environment variables and are never printed. The workflow summary records the
health and `/me` URLs. `/me` additionally requires a key issued in that PR's database.
After deployment, create and approve a key through that PR's credential UI, then call `/me` manually.

Example after deployment (use the actual host printed in the workflow summary):

```bash
curl -i -H "X-API-KEY: $API_KEY" \
  https://soba-pr.api.gov.bc.ca/pr/123/integrations/v2/health
```

Expected body: `{"status":"OK","timestamp":"...","gatewayAuthenticated":true}`.

The reusable/manual gateway workflow also accepts `integration_enabled: true`; manual runs require
the backend JWT settings to have been deployed already.

### Dev, test, UAT and prod

On Merge and the Release to Test, UAT and Prod workflows publish the integration service with
`integration_enabled: true` and `integration_health_check: false`, like PR Open. The route is
`/integrations/v2/` on the release's gateway host, and the service is `<release>-integrations-v2`.
Each `values-<env>.yaml` sets `backend.integrationGateway` to match: the Gold APS issuer and JWKS
URI, and `publicUrl` on the gateway host; the chart sets the audience to the service name.

| Environment | Integration API URL |
| --- | --- |
| dev | `https://soba-dev.api.gov.bc.ca/integrations/v2` |
| test | `https://soba-test.api.gov.bc.ca/integrations/v2` |
| uat | `https://soba-uat.api.gov.bc.ca/integrations/v2` |
| prod | `https://soba-prod.api.gov.bc.ca/integrations/v2` |

The gateway check publishes both services on the host of `publicUrl`, so changing it moves the
routes.

Each values file also sets `backend.credentialIssuer.apsCredentialIssuerV3.environmentAppId`, the
appId of a Product Environment on that environment's gateway; the integration ACL admits it. Test
and UAT share `gw-7f49d` and, for now, one Product Environment, so a test key passes UAT's ACL.
Give them separate Product Environments to stop that. Each Product Environment must use
`kong-api-key-acl` and link `<release>-integrations-v2`.

Every environment issues keys, with the `api-keys` feature and the APS credential issuer. No
workflow removes `integrations-<release>` from these gateways; to withdraw one, publish an empty
configuration under that qualifier, as PR Close does.

## Public proxy check

Publishes a reverse proxy on the BC Gov API Gateway (APS) in front of a SOBA backend and
checks `/health` through it. The route has no gateway plugins, and the frontend still calls
the backend through its OpenShift route.

```text
https://<public host>/health
  -> http://<release>-backend.<namespace>.svc:4000/chefs/api/v1/health
```

Every path under the public host maps to `/chefs/api/v1`, so application authentication still
applies to everything except the public endpoints.

## How it runs

- `pr_open.yaml`, `on-merge.yaml` and the release workflows call `gateway-proxy-check.yaml` after
  the deploy.
- The workflow reads the gateway ID, product environment appId, upstream JWT issuer and
  `publicUrl` from the deployed backend's ConfigMaps (`<release>-backend-credential-issuer` and
  `<release>-backend-app`), so it publishes what the backend uses. The values files are the only
  place these are set.
- The workflow renders `service.template.yaml` with `scripts/generate-gateway-config.mjs` and
  publishes it with `gwa publish-gateway --qualifier proxy-proof-<release>`, which replaces only
  that qualifier's configuration.
- Gold PR routes use `soba-pr.api.gov.bc.ca/pr/<number>/`, e.g.
  `https://soba-pr.api.gov.bc.ca/pr/173/health`. Dev uses
  `https://soba-dev.api.gov.bc.ca/health`.
- The check passes when `gwa status` reports the service `UP` and its `env_host` returns HTTP
  200 from `/health` with `status: OK`. The job summary records the URL.
- `pr_close.yaml` publishes `services: []` under the same qualifier and waits until the service
  is gone. Publishing and cleanup for a release share a concurrency group, and publishing is
  refused once the PR is closed.

## NetworkPolicy

`deployments/helm/soba/templates/backend/networkpolicy-aps.yaml` lets the APS namespace reach
backend pods on port 4000 (public proxy check) and 4001 (integration API). The OpenShift router
reaches only 4000. PR and Dev values select the Gold APS namespace with labels
`name: b8840c` and `environment: prod`. Any other release needs `gatewayNetworkPolicy` enabled
in its values before a check; the workflow fails when `<release>-aps` is missing.

## Configuration

Each GitHub environment (`pr`, `dev`, `test`, `uat`, `prod`) needs only its OpenShift access and
its own publisher account. Keep the GWA secrets on the environment, not the repository, so an
environment without them fails instead of publishing with another environment's account.

| Kind | Name | Value |
| --- | --- | --- |
| Variable | `OC_NAMESPACE` | Namespace holding the release |
| Variable | `OC_SERVER` | OpenShift API URL |
| Secret | `OC_TOKEN` | Can read deployments, services, endpoints, configmaps and networkpolicies |
| Secret | `GWA_CLIENT_ID`, `GWA_CLIENT_SECRET` | Service account with `GatewayConfig.Publish` on the environment's gateway |
| Secret, when automated health checks are enabled | `APS_INTEGRATION_HEALTH_API_KEY` | CI API key approved for the environment's Product Environment |

The APS host (`api.gov.bc.ca`) and the pinned gwa-cli release and checksum are constants in the
workflows. Everything else comes from the values files:

| Environment | Gateway | Product environment appId | Gateway host |
| --- | --- | --- | --- |
| `pr` | `gw-d3969` | `94521B49` | `soba-pr.api.gov.bc.ca/pr/<number>/` |
| `dev` | `gw-93f93` | `5343268B` | `soba-dev.api.gov.bc.ca` |
| `test` | `gw-7f49d` | `ECCD2AD2` | `soba-test.api.gov.bc.ca` |
| `uat` | `gw-7f49d` | `ECCD2AD2` | `soba-uat.api.gov.bc.ca` |
| `prod` | `gw-6cd63` | `50CC76F8` | `soba-prod.api.gov.bc.ca` |

## Manual check

Manual runs need the workflow on the default branch. Run **Gateway proxy check** with an
environment (`dev`, `pr`, `test` or `uat`) and an existing release; the gateway and host come from
that release's ConfigMaps.

## Cleanup

PR Close removes a PR's gateway configuration. To retry a failed cleanup, run **PR Close** manually
with the PR number. The NetworkPolicy is removed with the Helm release.

## Local rendering

Needs Node.js 20+ and no credentials.

```bash
export GATEWAY_ID=gw-d3969
export GATEWAY_QUALIFIER=proxy-proof-soba-pr-173
export GATEWAY_SERVICE_NAME=soba-proxy-proof-soba-pr-173
export GATEWAY_HOSTNAME=soba-pr.api.gov.bc.ca
export GATEWAY_ROUTE_PATH=/pr/173/
export BACKEND_HOST=soba-pr-173-backend.your-namespace.svc
node deployments/gateway/scripts/generate-gateway-config.mjs
```

## Troubleshooting

- Job skipped: the deploy failed.
- Validation step exits 1 without a message: the release must start with `soba-` and be at most
  49 characters, and `OC_NAMESPACE` must be a valid namespace.
- Validation step names a value: the deployed release lacks it. Redeploy, after setting it in the
  release's values file if it isn't there. Releases deployed before these settings existed fail
  here until they are redeployed, even with `integration_enabled` off. `publicUrl` must be
  `https://<host>/integrations/v2`, or `https://<host>/pr/<number>/integrations/v2` for a PR.
- `/health` fails: check the NetworkPolicy labels, ready backend endpoints, and any plugins
  inherited from the gateway.
