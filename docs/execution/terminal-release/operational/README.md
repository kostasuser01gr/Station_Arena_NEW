# Two-phase admission and no circular prerequisites

This layer separates analytics capability and authorization from evidence that
can only exist after isolated resource creation. Final production acceptance
still requires exact measured DO request/duration series and verified cleanup.
Reconciliation never treats NOT_AVAILABLE as zero, a production positive control
as isolated usage, or a fixture as provider acceptance.

The candidate may prepare, but cannot admit itself. DOT must pin a reviewed
workflow/head independently, verify the hosted run and artifact metadata, and
claim the matching authorized transaction in its revision-controlled private
registry. A single-use signing key and ephemeral receiver key let untrusted
transport carry ciphertext, not credentials or private staging identifiers.
Wrong run/attempt, mismatched readback, duplicate claim, replay, stale receipt,
production target, or unavailable provider evidence fails closed. Provisioning
and live ingress are not implemented or armed by this fixture. A missing runtime
receipt still prevents production, even if capability preflight passed. No
provisioning is performed in the hosted synthetic exercise.

See [governance](../../ENGINEERING_CONSTITUTION.md). The invariant is
**NO_CIRCULAR_PREREQUISITES**: capability, authorization, provisioning,
observation, collection, and final acceptance have phase-correct prerequisites.

## Live driver boundary

The separate live workflow is prepared but not armed: only a DOT-reviewed commit
adding the exact nonsecret start pin can create readiness, and no start pin is
included. A second, non-triggering Git path can carry only the opaque receipt.
Live and fixture preparation are distinct, signed purposes; there is no fixture
flag that enables staging. The existing browser driver accepts a single redeemable
in-memory handle from the verified live receipt, not the old dispatch-style
permit or arbitrary inputs. DOT still independently observes the exact staging
deployment and isolation before issuance, verifies ingress on the provider and
owns its bounded cleanup.

Browser results verify sustained continuity and separate authenticated persistence
after reload. Browser-only artifacts omit the raw scope tuple, retain a binding
digest and never certify release admission. Actual successor-specific provider
regressions, independent exact-scoped telemetry, managed rollback and forward,
cleanup and production remain separate required operations. No authorized live
run, new staging resources or provider side effects are performed by verification
of this code.
