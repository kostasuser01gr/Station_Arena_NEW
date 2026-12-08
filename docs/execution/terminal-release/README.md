# Station Arena Constitutional release transition

This is the release layer for the Engineering Constitution, not a deployment job.
It leaves the 19 invariant rules, the eight regression assets, the behavioral
source digest, and the historical candidate/NO_GO record unchanged. All
subsequent transitions need fresh, independent evidence for the same application
source and the artifact/binding identities carried across the chain.

`JOURNAL.json` is the public candidate anchor. It contains no production billing,
participant, or authentication details. Privileged receipts, exact environment
IDs, and raw evidence stay in the private project record. Operators call
`verifyJournal` with independently observed original provider, hosted test,
GitHub, and Drive readbacks. Never implement the observer by echoing back the
journal or treating a GitHub run title, dry run, URL, or copied assertion as a
provider observation. The synthetic observer in the unit test is test-only.
The pure verifier never creates a resource, deploys, or grants permission.

`CANDIDATE_VERIFIED → PROVIDER_ACCEPTANCE_PENDING → PROVIDER_VERIFIED →
PRODUCTION_ADMITTED → DEPLOYED → PRODUCTION_VERIFIED → TERMINAL_RELEASE_SEALED`

- Every mutation is gated separately by trusted owner authorization; a record
  can confirm an outcome, but cannot confer authorization or bypass permissions.
- Provider acceptance requires 25 concurrent real browser sessions against
  isolated Cloudflare for at least 600 seconds, p95 ≤ 2 seconds, each required
  regression check, and same-state managed-aware rollback/forward.
- Before a production upload, require verified staging cleanup and production
  baseline, including exact bindings and a compatible fallback. Never replay a
  Durable Object initialization on an existing namespace.
- Production uses read-only post-promotion smoke and historical integrity
  checks. They do not prove observation of real participant behavior.
- Do not retry failed production promotion automatically. Record the precise
  failing evidence and preserve/restore the known safe live path as authorized.
- Canonical main synchronization and private report readback are final, not a
  substitute for the earlier gates. This policy does not alter host branch
  protection. Owner, financial, and environment capabilities are not inferred
  from repository content.
