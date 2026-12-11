# Reliability candidate contract (2026-12-11)

This branch is not production admission. The prior immutable release and main
remain intact. No new D1 migration or cloud product is required.

- Invite acceptance/dismissal: atomic membership + receipt; targeted real-time
  host refresh, coalesced reads, backoff and explicit inbox revocation.
- Recovery remains optional; status is authenticated and contains no code.
- Operator-only maintenance: inspect counts; retention plan contains exact
  private IDs; prepare statements only after review. Minimum age 30 days;
  delete only unreferenced practice records and expired sessions, max 100
  rows per operation. Preserve attempts, exam data, rooms, questions,
  invitations and unknown profiles. Never infer provenance from names.
  Historical reconciliation requires an explicit stable UUID evidence digest,
  as in the existing provenance module. No private manifest belongs in Git.
- Provider monitoring: fixed Worker and D1 identifiers, aggregate account
  quota input only, UTC day. Missing values and unverified plan remain
  unavailable; no automated billing or account-level configuration changes.
- Optional bounded telemetry is disabled unless explicitly enabled after
  independent financial admission. No raw URLs, IDs, payloads, headers,
  IP addresses or exception text in custom logs.
- Lazy route bundles are measured in build output; no assertion of improved
  production end-to-end latency without a real production comparison.
- QA must pass before packaging. Native authenticated deployment and
  production smoke, main reconciliation and new tag remain separate gates.
