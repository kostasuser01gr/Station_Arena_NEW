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
