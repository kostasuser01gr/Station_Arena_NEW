# Station Arena: temporary validation OIDC admission

**Provider admission: NO-GO.** No new preview, D1, or namespace was provisioned.
The owner conditionally approved GitHub Actions OIDC for synthetic validation only.
This did not authorize perimeter or production changes, paid services, or publication
of a reachable Preview without adequate protection of shared production quotas.

The isolated token-exchange verifier in `deployment/arena-preview-oidc.mjs` uses
GitHub's fixed JWKS endpoint, RS256, immutable repository and owner IDs, exact
approved dispatch ref, subject, workflow, workflow SHA, candidate SHA, run ID and
run attempt. Expiry is bounded by the token and the operator's admission window.
The required replay adapter must claim each signed token once, atomically across
isolates, and make no use of production state. Tests use generated keys and an
in-memory adapter only. No real GitHub credentials or provider acceptance are tested.

The provider config rejects OIDC builds for both managed and rollback Preview
artifacts; the new verifier is not wired to an exposed endpoint. It is not a
full gateway. Remaining work includes the isolated transactional replay/session
store, browser cookie and per-request authorization, authenticated HTTP/WS
acceptance, and active expiry of existing sockets, including after hibernation.
The authorized validation workflow must use only a standard hosted runner and
an explicitly admitted dispatch, with no identity credentials in published outputs.

## Blocking evidence

- The exact workers.dev endpoint has no verified pre-invocation gate within the
  authorized OIDC-only scope. A hostname check, token rejection or a Worker
  rate-limit binding does not stop rejected requests from consuming shared
  Workers quota. Dedicated D1/DO state does not partition that quota.
- A zero-length account entitlements result did not establish the active plan.
  Prior historical financial documents and current aggregate use do not
  independently prove the current Workers plan. Do not retry denied Billing
  reads without changed permissions or request those financial documents again.
- Do not use version URLs or production bindings as substitutes. Keep the
  emergency runtime and PR #5's draft and no-auto-merge settings unchanged.

Provider references: [Workers limits](https://developers.cloudflare.com/workers/platform/limits/),
[Workers rate-limit binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/),
[Preview hostnames](https://developers.cloudflare.com/workers/previews/custom-domains/),
[GitHub OIDC claims](https://docs.github.com/en/actions/reference/security/oidc).
