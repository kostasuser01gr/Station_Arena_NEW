# Station Arena engineering constitution · V2

**Authority.** GitHub is the canonical implementation and evidence index. Private technical records stay in the existing restricted Drive. The live Worker/version and data are not inferred from main, a demo, or a passing job. Use a single authorized candidate writer and compare-and-swap ref updates. Changes to scope, permissions, plan, identity policy or production require explicit owner authority; do not infer them from a candidate directive.

**Mandatory gates.** Preserve permanent IDs, independently scoped sessions, historical attempts and immutable results. Deadlines, authoritative membership, accepted writes and liveness are separate. A room can remain persistent while an expired legacy wrapper retires; accepted progress must survive recovery and rollback. Validate no double score, no replay side effects, no stale actor/round authorization and no silent loss of progress. Mutations need atomic state and receipts. Test a historically failing control and the unchanged path, a populated fixture where relevant, and actual recovery, not just rejection. Invariants and reusable regression paths are enforced by the existing execution validator, not a second release ledger.

**Evidence.** A passing wrapper cannot certify a skipped test. Every material hosted claim needs the expected named step in the exact workflow, original run/job, immutable source and compatible behavioral digest, mapped invariant and requirement, threshold, scope and limitations. Default validator mode checks structure only. `node docs/execution/verify.mjs --verify-hosted` additionally checks the official GitHub run and job API against the pinned source tree (fetch the tested SHA if necessary), using an existing credential only if provided. Even this does not prove that the assertions are adequate; negative controls and careful review establish the tested confidence. Evidence that is absent, stale, synthetic-only, not reproduced, unauthorized or not automatable must remain qualified. Historical status records in the old ledger are preserved as historical; they do not grant current admission.

**Changes and resources.** Prepare an impact map for requirements, invariants, affected data boundaries, historical defects, rollback and workload. Revalidate affected inputs and once at the integrated boundary; ordinary prose updates do not invalidate behavioral scope. Measure comparable synthetic work and do not infer cloud cost or live latency. Keep Free-tier usage bounded, no recurring or speculative work, and do not weaken source integrity or hide failing checks.

**Approved boundaries.** The V2 candidate uses human-approved self-declared participant names, not proof of real-world identity. Retained lobby membership is not a permanent seat quota. Up to 25 eligible ready participants can enter each match, independent of historical membership. Existing authentication, scoring and anti-abuse controls remain. The qualified past isolated staging pass is not the successor’s provider acceptance. Administration, Vercel, new resources, live participant tests, payment/billing changes, main merge and deployment are excluded by current scope. Native assistive technology and actual participant behavior are separately unverified. These policies cannot be changed by code alone.

**Closure and exceptions.** Document evidence and limitations in the existing ledger, gate tables and this constitution’s linked records. A successful synthetic candidate is not release admission; stage on the existing supported Cloudflare lifecycle only under separate authority, keeping production D1/DO identities and a compatible paired rollback. No repeat of initial DO migration. Open a previously closed class only on failed invariant, changed dependency, missing material evidence or contradiction. The proof of completion is bounded and source-specific, not a progress percentage.

### Controlled promotion

[The executable release transition policy](terminal-release/README.md) governs
provider acceptance, production admission and the final seal. The candidate
receipt alone is not production admission. The repository automation validates
the policy without holding deployment credentials or changing host permissions.

### NO_CIRCULAR_PREREQUISITES

Verify the capability and authorization to perform a phase before advancing.
Do not require evidence of a future operation as a prerequisite to performing
that operation. Keep capability checks, transaction authorization, provisioning,
runtime observation, evidence collection, and final acceptance separate. This
does not waive any security, telemetry, rollback, cleanup, or release gate.
See the [executable operational checks](terminal-release/operational/README.md).
