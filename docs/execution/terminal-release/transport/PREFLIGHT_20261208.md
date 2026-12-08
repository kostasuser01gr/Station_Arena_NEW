# Station Arena V2 operational preflight — NO_GO

No new provider transaction was initiated. Neither production nor main changed.

- **Invocation:** the candidate fixture workflow is absent from the default
  branch; the four dispatchable workflows there are CI, Workerd, ledger, and
  credential-free deployment preflight, not authorized live transport. The old
  staging workflow uses a historical branch, source and message trigger. A
  candidate push, workflow actor, commit SHA, rerun restriction and GitHub
  provenance identify a run; they do not prove external owner intent or a durable
  one-shot grant on their own. [GitHub event and default-branch rules](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_dispatch).
- **Existing authority:** a private revision-guarded DOT transaction record and
  independent Cloudflare readback were exercised during the previous attempt.
  An independently authenticated same-run handoff from that private authority to
  the new hosted live runner has not been demonstrated. No existing verification
  key/control interface or authorized workflow dispatch operation was verified.
  Do not convert a candidate permit, commit message, or observed public hostname
  into authorization. No new signer, account, permission, token or service.
- **Provider metrics:** existing credentials can read GraphQL DO analytics.
  The identical namespace-filtered query gives a positive production control
  (61 raw invocations and about 11.18 GB·s as of the check), but returns two
  empty series for the exact retired staging namespace. The exact test interval
  independently did not return a staging group. Ingestion delay, retention and
  sampling can affect observability; this is not evidence that the staging traffic
  was zero. Schema descriptions identify duration in memory-weighted GB·s.
  Invocation series report raw requests, not billable units; WebSocket weighting
  differs and hibernation affects duration. DO namespace/invocation metrics and
  billing are distinct. [Analytics](https://developers.cloudflare.com/durable-objects/observability/metrics-and-analytics/) · [Pricing units and weighting](https://developers.cloudflare.com/durable-objects/platform/pricing/).
- **Remaining:** verified live invocation with independently bound one-shot
  authorization; reliable exact-transaction DO evidence and current bounded
  admission. If available, acquire namespace observations with ingress disabled
  but before deleting that namespace, within the authorized cleanup window, and
  preserve raw scope, timestamp, sampling qualifications and units. Do not treat
  this plan as proven. No live successor regression, timed Cloudflare browser
  evidence, rollback, forward recovery or production check is replaced by the
  receipt adapter and fixtures.
