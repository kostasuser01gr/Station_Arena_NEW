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
