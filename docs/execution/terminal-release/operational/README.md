# Station Arena — direct release procedure

The product is the application, not an execution platform. This branch proposes a simpler release path. The earlier frozen release, its approvals, and its detailed controller specification remain historical at commit 7f3ba2f5a5582a83e70cf4447f24b9bd2116dc29. They cannot authorize a different application.

## Normal usage

Up to 25 simultaneous eligible players must be able to play without a lifetime room-membership cap, daily learning quota, or eviction of historical identities. Existing authenticated sessions, anti-abuse protections, server-authoritative scoring and match rules remain. The active match roster is 2–25 ready participants, not 25 lifetime members. Provider quotas remain real constraints.

## One direct cloud procedure

1. **Verify:** use existing CI for the exact application, including 25-client concurrency, old-member return, history and idempotency regressions. Use the existing GitHub, Cloudflare and restricted Drive connections. Record the exact source and paired managed/rollback artifacts; do not reuse old application evidence as current proof.
2. **Stage:** after approval of the new source and resource scope, use one isolated Worker, one synthetic D1 and its SQLite Durable Object. Verify owner, IDs, bindings, current Free-plan headroom under R23, cleanup reserve and the available HTTP/D1 transport. Execute the existing hosted 25-client/600-second test, p95 <= 2000 ms, eight successor scenarios, same-state rollback/forward and telemetry; continue independent safe checks after a latency-only failure. Record real results in the existing private registry.
3. **Clean:** close ingress, reconcile uncertain operations, verify exact-ID cleanup and production history/unchanged bindings. A failed gate remains failed; no automatic retry.
4. **Release:** only after actual staging acceptance and separate owner approval, deploy the verified new artifacts to the existing production bindings, smoke-test, verify history, synchronize main and seal the release.

No mandatory new executor, WIF, local Mac, Wrangler, credential transfer, proxy, additional permanent infrastructure, repeated fixture certification or duplicate ledger. The existing operational modules are optional implementation tools, not an additional release platform. Never bypass permissions, isolation, integrity, budgets, or mandatory cleanup. Do not publish private archives, credentials or participant records in the public repository.

The existing authorized third staging transaction is pinned to the earlier frozen release. It must not be used for this changed candidate. New-source validation, package verification and an explicit scope reconciliation are required before any provider mutation.
