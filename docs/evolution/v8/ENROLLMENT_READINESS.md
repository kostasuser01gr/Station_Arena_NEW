# V8 Core — active enrollment and production release contract

**Current state:** enrollment technical hardening and affected release freeze PASS; supported production enrollment authorization BLOCKED. This document is the current operational contract, not authorization or an executable provisioning transport. The previous runbook, including superseded instructions and historical test evidence, is retained verbatim in [history/ENROLLMENT_READINESS.pre-reconciliation.md](history/ENROLLMENT_READINESS.pre-reconciliation.md). Historical canonical evidence remains in EVIDENCE.json and Git history.

## 1. Verified technical baseline (do not repeat without relevant changes)

- Approved private mapping: exactly 19 permanent identities, 37 distinct normalized recognition keys, zero collisions; no real mapping in public GitHub or CI.
- Hardened production helper: worker/v8-registry.mjs at 55a40a8728c31b68b02f1573e0a76b1b33705a65. Enforces 19 real member IDs, 37 distinct keys, zero shared keys, no duplicate IDs, no invitation creation, no legacy merging or participant admin roles. Synthetic fixtures use a separate explicitly scoped helper.
- Atomic exclusive initial admission is enforced inside the existing D1 batch, using the existing registry state constraint. Competing calls through the hardened helper cannot both commit; rejected operations roll back. Unknown outcomes propagate without automatic retry. This is not a guarantee against arbitrary privileged SQL writers or proof of native dashboard transaction semantics.
- Synthetic enrollment hardening: CI 47682545962, job 146186705701, 5/5 PASS; identical and different competing rosters, late failure, unknown outcome, strict invariants. Prior CI 47681897019 (3/3), 47680205386 (19 profiles / 37 keys / 25 clients), and 47679067958 (admin 4/4) retained. Affected compatibility runs 47682441244, 47682441254, 47682441269, 47682441233 all SUCCESS. No further development or redundant validation.
- Migrations 0008–0012 already applied; preserve 18 historical tables and all educational content. Never replay.
- ChatGPT Administration is independent, isolated from public routes, and not a Core prerequisite. Full V8 completion still requires its separate acceptance.

## 2. Active frozen release

| Field | Verified value |
|---|---|
| Source | 87469c80f5806ab45cb6ccd776da17aa5bc1daa7 |
| CI / job | 47682699904 / 146187170112 |
| Deployable files | 11 |
| Deployable bytes | 494540 |
| Transfer SHA-256 | 49521fa1bbd71644b19322b12db75c28e285b156ab44083af2de775bc1d643b6 |

All 11 deployable files and compressed payloads match the previously independently verified freeze; configuration differs only in the generated synthetic D1 UUID. The hardened private enrollment helper remains isolated from the deployed application bundle. Do not regenerate the frozen artifact unless relevant source inputs change. Verify the transfer digest and existing provider bindings before any authorized deployment. Earlier frozen sources are historical, not the active deployment pointer.

## 3. Authorization and admission (before any legitimate live write)

1. Establish an officially supported, independently authorized private production invocation of the hardened enrollment contract. The previous host denial remains binding; do not retry, delegate, or route that denied operation through another tool or transport. Cloudflare native console capability alone does not establish authorization or the required atomic transaction contract. Feedback receipt 797b7c2d-06a2-4830-93e1-dc07f4fecdc4 is not an authorization grant. If supported execution is unavailable, retain CORE-02 as blocked.
2. Once authorization exists, reconcile fresh bounded resource and financial admission (EUR 0 additional), verify exact existing database identity, retained V7 rollback version, registry emptiness, already-applied migration state and historical integrity. Do not rely on stale telemetry as current quota or billing certification. No paid fallback.
3. Privately verify the exact approved permanent ID-to-key mapping before any authorized enrollment. Counts alone do not prove mapping equality. Use only a genuinely authorized method satisfying the hardened strict/atomic contract. No per-participant manual insert fallback, arbitrary SQL transport or public roster publication.
4. Independently verify the committed production registry: exactly 19 active real members and 37 approved distinct keys, exact IDs and mapping, zero collisions, invitations, legacy links, duplicate admin profiles and FK violations; new progress initialized as expected, preexisting historical data and educational content unchanged. On uncertain outcome, do not replay; obtain independent readback and resolve before further authorized work. Do not disclose private inputs in GitHub, CI logs or artifacts.

## 4. Conditional production acceptance sequence

1. After CORE-02, CORE-07 and CORE-08 genuinely pass, reuse the active frozen release and verified existing bindings. Deploy only to the existing Worker; retain V7 rollback. Verify provider version and traffic.
2. Complete affected live acceptance: first-name-only Greek/Latin recognition, session continuity, persistent profiles and authorized quiz history, dashboards, adaptive learning, recommendations, individual/collective statistics, challenges, achievements/XP, Team Hub, multiplayer, admin denial, Chromium/WebKit, responsive and PWA. Verify 25 simultaneous active clients across the approved 19-profile model with an authorized workload that creates no additional permanent identities and does not contaminate participant history. If a safe authorized live workload is unavailable, retain the live gate.
3. Verify historical integrity and educational content, bounded resource observations, stability, security and rollback readiness. On failure restore retained V7 traffic without dropping additive data or merging identities.
4. Only after every applicable live gate passes, fast-forward main using its verified expected HEAD and persist independent Core terminal acceptance. Keep administration isolated and outstanding until its own gates pass.

## 5. Current execution boundary

CORE-02 remains the first blocked production dependency. Fresh financial admission, enrollment, deployment, live acceptance and main synchronization are conditional on genuine authorization. Previous roster, CI, migration and frozen evidence remains valid in its documented scope. No new infrastructure, plugins, subscriptions, paid services, local installation, production migration replay, private data publication or security-control circumvention.
