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


## Remote runtime admission review (2026-12-07)

**Decision: NO-GO for the current authorized scope.** No dev session, private
Worker, temporary account, zone, or resource was created.

| Requirement | `wrangler dev --remote` on a standard CI runner |
| --- | --- |
| Actual Cloudflare Worker runtime | Supported; unlike local Worker execution with individual remote bindings. |
| Authenticated ingress | Wrangler supplies a preview-session token through its developer proxy. Keep any future runner proxy on loopback; no public proxy or token sharing. Production-grade private ingress for this exact configuration is unverified. |
| Shared quota protection | No verified Cloudflare guarantee for rejection before metering or a separate/hard-budgeted quota; remote bindings are not free by construction. |
| Independent synthetic D1 | Supported through an explicitly configured distinct `preview_database_id`; omission can select the regular bound database. No independent synthetic database was admitted or verified. |
| Independent DO state | Remote DO support does not prove a distinct namespace or continuity across legacy dev uploads. Named Preview-local isolation documentation does not establish legacy dev-session isolation. |
| Authenticated WebSocket and 25 simultaneous clients | Not demonstrated for this transport, including unauthenticated denial, session expiry, reconnect and latency. Synthetic Workerd evidence remains valid in its original scope. |
| Managed rollback and forward recovery | Temporary bundle reloads are not Cloudflare version rollback; no evidence of exact rollback/forward versions sharing the same isolated D1 and DO state. |
| Exact candidate artifact | A pinned input digest is possible; provider readback proving the exact running artifact and rollback pair is unverified. |
| EUR 0.00 | No additional cost was incurred by this read-only review; cost admission for execution remains unverified. Prior evidence is reused. |

Other options: local development with remote bindings does not run the full app
on Cloudflare; a service-bound private deployed Worker needs a separately
authorized deployment and cannot be targeted as a named Preview by a service
binding. Claim deployments provision a separate temporary account, outside
scope. Dynamic Workers require Workers Paid. Version URLs are not a data-isolated
replacement. None is eligible for provisioning on the current authorization.

The existing OIDC refusal remains hard. Resume a provider proof only after a
supported protected path is documented, genuinely authorized and financially
admitted. Before any synthetic writes, verify exact artifact identity, distinct
D1 and DO identities and no production bindings; before any release, prove
authenticated WS, 25 simultaneous clients and same-state rollback/forward
recovery. Independent Administration remains a separate authorization and
invocation gate, not evidence that Core production has passed.

Primary references: [Development and remote binding modes](https://developers.cloudflare.com/workers/local-development/),
[Wrangler developer proxy source](https://github.com/cloudflare/workers-sdk/blob/main/packages/wrangler/src/api/startDevWorker/RemoteRuntimeController.ts#L1997-L2048),
[D1 preview binding selection](https://developers.cloudflare.com/workers/wrangler/configuration/#d1-databases),
[Named Preview isolation](https://developers.cloudflare.com/workers/previews/resources/),
[Worker rollback](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/),
[Temporary claim deployments](https://developers.cloudflare.com/workers/platform/claim-deployments/),
[Dynamic Workers pricing](https://developers.cloudflare.com/dynamic-workers/pricing/).
