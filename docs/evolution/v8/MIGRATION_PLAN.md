# V8 migration plan — NOT AUTHORIZED FOR PRODUCTION EXECUTION

Apply only in existing admitted D1, in order, following the original transaction-aware migration splitter. Before any mutation, verify resource and database identity, exact migration hashes, existing schema objects, bank 196/621/12, 171 UNKNOWN / 27 test at V7 baseline, current history fingerprints and FK integrity; reconcile legitimate intervening live activity instead of assuming counts cannot change. Do not copy private rows out of provider execution. Back up or confirm recoverability without new paid services. Stop on any discrepancy. No rerun of already-applied migrations.

- `migrations/0008_v8_registry.sql` — SHA-256 `edf728e6ca309cd7ef09e71c8d24bd4a1625cc0c6f55eb36e6b77b54816c7f6b`
- `migrations/0009_v8_personal.sql` — SHA-256 `1100d9dd70287f2b30da17a9ab7a4790261b10dd749ce1d88748591cd5008115`
- `migrations/0010_v8_team.sql` — SHA-256 `e301f3b335115b8038fabf8119dbb03a600719fa6c6fa19865f26120c293a74e`
- `migrations/0011_v8_legacy_links.sql` — SHA-256 `cd9cc5266dfa8bad744a4f22468e1ff4892ba892ee157915762bdaa6df637115`

After each additive migration, check new table/index definitions, foreign-key integrity, unchanged pre-existing rows and V7 online compatibility. Do not seed synthetic users or real roster until the V8-specific release gate is admitted. Privately issue invitation codes only to approved verified individuals; do not infer historical ownership or reclassify UNKNOWN by name. Verify exact roster scope and one-time delivery without logging raw IDs or credentials. Verify candidate bundle and assets, existing bindings, no new DO class, no paid resources, existing URL, frozen hashes and provider version. Promote only after gates; live tests must be scoped, approved and isolated from real participant analytics. On failure restore retained V7 provider version 8 at 100%; retain additive tables and all history. V7 cannot expose V8 linked archives or team features and restores legacy first-name enrollment (new independent identity only); communicate temporary feature unavailability. Never drop tables or merge identities in rollback. Verify rollback readback and integrity. Final fast-forward main only after successful live V8 acceptance.

- Candidate additional `migrations/0012_v8_individual_challenges.sql` — SHA-256 `c898f5da19d879e717a2be888a9dd3d9ed15e07463dc333d5922fe200ebd837d`; not applied; targeted hosted and full synthetic Workerd migration validation PASS; production admission still locked.

## Actual execution
All five migrations 0008–0012 applied once after V8 controlled admission. 18 new schema objects, exact hashes, 18 pre-existing table row fingerprint matches after each batch, zero FK violations. Do not replay. See EVIDENCE.json#controlledMigration.

## Current authoritative execution boundary
The five migrations are already applied and must not be replayed. Earlier invitation provisioning instructions and unapplied-status notes are historical only; final owner decision requires self-declared recognition with no invitations. Core production is independent of positive ChatGPT administration, but requires supported private provisioning, live security/functional acceptance, and fresh bounded resource admission. No production action before these gates; preserve V7 rollback and all data.
