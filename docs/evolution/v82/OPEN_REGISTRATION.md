# Station Arena V8.2 — open name registration

Successor candidate; it does not change deployed V7 or either frozen V8 lineage.
The owner withdrew the 19-identity/37-key allowlist. No roster or eligibility
integration is used, including in the synthetic tests. The R04 content scope
covers only the exact existing approved question bank at the existing URL.

- A normalized first name is a display value, not a credential. New profiles
  receive an independent random UUID. Active browsers return to the same profile.
- A 15-minute server-issued HttpOnly registration attempt and a unique,
  domain-separated verifier allow atomic retries with no schema migration.
  Concurrent submissions with one attempt must share the same profile and
  session; separate attempts in independent browsers may use the same name.
  The UI serializes user actions across supported tabs with Web Locks and
  does not automatically replace an unresolved expired attempt.
- The existing 25/minute and 250/day registration budget counts committed
  new profiles, not replacements or replays. There is no total account cap.
- Open profiles have rolling 30-day server sessions and optional single-use
  cross-device recovery. Logout revokes the current session. Auth secrets
  are never saved in browser localStorage. Without a valid session or a
  saved recovery code, there is no recovery by name.
- Historical data is not linked by name. Open and historical Team Hub items
  and rooms are separated. Open directory names are hidden by default except
  to the participant; named sharing is opt-in. Administrative permissions
  remain independent and ordinary registration can never create an operator.
- The unchanged D1/DO/PWA bindings and historical contents remain. No migration
  file is added or replayed. Before deployment, recheck provider state and the
  marginal request/row envelope for the existing R23 no-cost release budget.
  V7 rollback changes traffic only; it does not delete new profiles or progress.
- Production acceptance is separate from the synthetic 25-client test.
  Use an authorized bounded non-scoring workload and actual participant
  sessions; do not generate fake educational scores or contaminate history.

Canonical content scope: commit 7e8766c9e32c0634669e7536838dbe480d05e54f.
