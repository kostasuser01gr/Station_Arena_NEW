# Station Arena V2 transport verification

Current release verdict: **NO_GO**. This directory is verification-only; the frozen Worker, assets, lockfiles, schema and production are unchanged. The only active workflow here is credential-free, owner/repository scoped, and uses disposable **localhost** fixtures. There is no workflow dispatch input, arbitrary target URL, staging transaction, or provisioning capability.

## Prior evidence

The old direct GitHub-hosted provider runner is a precedent, not authorization or successor acceptance: [run 48001840800](https://github.com/kostasuser01gr/Station_Arena_NEW/actions/runs/48001840800) observed 25 browsers for 601,781 ms at 873 ms p95 on an older artifact. Its historical branch, exact message and embedded transaction identifiers have no authority over a later release. The successor's [failed attempt](../ATTEMPT_20261208.json) reached 25/25 before an unexpected disconnect; no ten-minute result, exact p95 sample series, closure code, or provider DO series survived.

## Evidence contracts

- Chromium receives WebSocket traffic natively. CDP evidence records the handshake and physical lifetime; native events separately preserve close code, safe reason category and cleanliness. Payload content, credentials, raw URLs, query strings, and identifiers of participants/rooms are not retained.
- Browser, connection and logical recovery are not interchangeable. An observed availability gap remains a failed continuous-concurrency gate even when the same logical session reconnects. A short duration, false duplicates, inadequate observation, missing samples, and unknown provider counters fail closed.
- The runner geometry is fixed: 25 independent sessions, at least 600,000 ms continuous concurrency, p95 ≤ 2,000 ms, one exact staging origin, bounded requests and a one-shot expiry. Browser findings alone never satisfy provider, rollback, cleanup or production gates.
- Latency is journaled as it arrives, and the bounded partial report distinguishes failure from success. Artifacts have seven-day retention. Runner destruction, cancellation or failed upload can still prevent artifact publication. Treat absent evidence as absent, not zero.
- Version-pinned hosted fixtures validate transport observation and failure retention without contacting Cloudflare. They do not prove the successor's direct Cloudflare route or the ten-minute gate.

## Live admission boundary

The reusable staged scenario has no executable network-capable CLI or default host. An independently trusted control plane must supply an owner-authorized canonical signed permit, exact GitHub repository/actor/controlled workflow/run and attempt, provider resource ownership with isolated D1/DO identities, exact artifact alignment, zero-cost/resource evidence, a verified cleanup procedure and an atomic one-shot claim. The checkout being tested must not define its own trust anchor. The repository does not enable a live trigger or enroll a key; an existing independently trusted control plane is not currently verified. Do not change permissions or reuse the spent staging authorization. A new isolated transaction needs separate owner approval after the readiness record is reviewed.

The historical governance validator is retained. The transport fixture workflow is an additional regression asset, not a bypass around its prior hosted, release and rollback gates.

## Trusted execution preflight

The browser receipt now includes physically observed socket IDs per distinct test
context, a monotonic sample series, disconnection events and the observer's
sticky window result. The verifier consumes this receipt rather than assuming
that positive samples alone prove continuity; a provider result must match the
transaction, exact source and staging version independently. Absent or mismatched
measurements remain NOT_AVAILABLE. This adapter does not assert release admission;
rollback, successor-specific live regressions, cleanup and production are separate.

A credential-free candidate push demonstrably queues fixtures, not a live run.
The existing DOT-only private journal can claim an approved transaction using
revision checks, but that private state is not independently presented to a
runner by an authenticated existing invocation. Handing the candidate that private
state, a provider token, or a self-issued proof would not close the gap. None was
done. Neither an Ed25519 service nor a new infrastructure dependency is required
by this assessment; a verified equivalent handoff could satisfy the controls.
The existing conventional GitHub workflows on main do not run this live driver.
Retired staging remains absent; its two DO analytics series were absent even
when identical filters returned production data. See the [preflight record](PREFLIGHT_20261208.md).
