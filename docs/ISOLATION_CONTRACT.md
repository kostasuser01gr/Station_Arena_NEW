# New Station Arena — mandatory isolation contract

Status: local implementation verified; no remote provisioning executed.

| Resource | Required target |
|---|---|
| Worker | `station-arena-new` |
| D1 | `station-arena-new-db` (fresh database only) |
| DB binding | `DB`, exclusively the new database UUID |
| Static assets | `ASSETS`, only the new release's verified `dist/` |
| DO | `ROOM_EVENTS`, `StationArenaRoomEvents`, SQLite class in `station-arena-new`; fresh provider namespace verified by exact ID |
| URL | New Worker-specific `workers.dev` hostname under the existing account subdomain |
| Session cookie | `__Host-sa_new_session`, host-only, Secure, HttpOnly, SameSite=Strict |
| Browser preferences | `station-arena-new:v1` |

Never read, copy, migrate, rebind, deploy over, or delete the previous application's data or resources. Do not copy its settings, tokens, cookies, URL, or credentials. Both apps may use the same Cloudflare account but share its free-plan quotas. The new hostname and D1 UUID are not yet provisioned.

## Deployment admission gates

1. Owner approval `R15_R17_SYNTHETIC_ADMISSION_RECONCILIATION_20261206` (2026-12-06): financial admission for one bounded synthetic release uses independently verified Free plan evidence, hard provider quotas, current exact resource absence/inventory, available account-wide observations and the documented reserve. Missing instantaneous telemetry remains unknown, not zero; shared service-availability risk accepted, no expenditure authorized. Abort on quota, identity or authorization failure. R20 and R23 require actual live/post-deployment evidence. No new runtime limits. Before final educational/visual acceptance, only empty/synthetic content may be provisioned and tested; keep R02–R04, R06, R21, R22 and R24 open. No confidential data exposure or changed scoring, session, architecture or dependencies. Recheck exact identities/inventory immediately before each initial resource creation; preserve the account-specific verified Free-plan evidence. Do not retry prior unchanged HTTP 403.
2. Complete semantic typecheck, reproducible frozen-lockfile frontend build and technical browser acceptance. Owner-approved synthetic release may precede final educational approval/coverage and exact visual acceptance; these remain mandatory for final acceptance.
3. Create only the new D1 and read back its exact name, UUID, and empty application schema. Never apply migrations to an existing app database. Apply `0000_isolation.sql` first, then `0001.sql`, `0002.sql`, additive `0003_daily_budget_day.sql`, and additive `0004_room_event_journal.sql`; verify identity and fresh schema. The index preserves the existing daily activity policy and all records; the journal provides atomic metadata-only room revisions. Abort if any check fails. The isolation migration rejects databases with existing application tables; it is not permission to probe or migrate the old database. No legacy data is required.
4. Create only the new Worker, with binding `DB` referencing the verified fresh UUID, and new static assets. Route `/api/*` to the Worker before SPA fallback. Enable only the new workers.dev hostname; no custom domains or existing routes. No other service bindings except the explicitly authorized same-Worker SQLite room event namespace. Verify its new identity, class and SQLite storage; never reuse an existing namespace. No production secrets copied. Verify resulting binding and URL via provider readback before traffic testing. Never use an existing Worker as the upload destination.
5. Use synthetic participant and question fixtures only for initial live tests. Test 25 concurrent clients in the approved bounded validation envelope, aborting on provider quota errors without paid fallback. Import approved private content into the new database only; never commit private content or participant credentials to public GitHub.
6. Read back deployed commit, assets, bindings, data isolation, HTTPS, and release evidence. No successful local test substitutes for a real Cloudflare deployment test.

## Defense in depth

Each API request checks a deployment-specific D1 identity row before application data is accessed. Missing, foreign, or invalid identity fails closed with 503. The initial identity migration rejects an occupied legacy database. This is a supplementary runtime guard; the actual provider UUID/name and authorization checks are mandatory, since an identity marker is not cryptographic proof of a physical database's identity. Static assets have no database dependency. This adds one indexed identity lookup per API request; include it in quota estimates.

Official references: https://developers.cloudflare.com/d1/platform/limits/ ; https://developers.cloudflare.com/workers/static-assets/binding/ ; https://developers.cloudflare.com/workers/static-assets/routing/single-page-application/ .

## Approved educational technical acceptance method

Owner approval `EDUCATIONAL_AGENT_TECHNICAL_ACCEPTANCE_20261206` (2026-12-06): R02, R03 and the technical portion of R04 use reproducible, source-grounded agent validation of the approved Operations Manual scope, including native text, relevant visual interpretation, semantic coverage, bilingual accuracy, answers/distractors, assessment quality, exact-version integrity and importer compatibility. Relevant native visual/text extraction may satisfy the technical source requirement without exhaustive literal OCR of irrelevant or duplicated material. This is technical agent validation, not independent human or company approval. All substantive acceptance criteria and the 25-gate denominator remain. Actual exact-version operator acceptance, applicable current-company-policy confirmation and explicit company authorization for unrestricted public internet first-name-only entry are still required before real content staging/activation. All exact-version checks, unique all-ID approval, trusted operator authority, disabled staging and guarded activation/rollback remain unchanged. Historical synthetic-only hold statements describe earlier admission, not a reversal of individually verified R02/R03. See `docs/execution/NEXT_EXECUTION.json` and `docs/execution/VALIDATION_REPORT.json#educational_methodology_applied_20261206`.

## Approved R23 project-attributable financial acceptance method

Owner approval `R23_PROJECT_ATTRIBUTABLE_ZERO_COST_20261206` (2026-12-06): the absolute EUR 0.00 additional project expenditure requirement and Cloudflare Free-only operation remain unchanged. R23 accepts convergent evidence from exact historical account-matched Free-plan PDFs, official Free pricing and enforced limits, actual post-deployment provider usage, unchanged resource inventory, no project paid provisioning or billing mutations, exact release traceability and actual history-preserving rollback. This is project-attributable acceptance under applicable Free-plan conditions, not certification of current account subscription, accrued/unbilled charges or overall invoice balance. The unavailable independent account-wide billing readback remains explicitly unverified and is a non-gating limitation under this approved method. No new gate, paid fallback, plan upgrade or billing mutation is permitted. Preserve earlier evidence; reassess if plan, cost, scope or workload conditions change. Version 6 is the terminal accepted release. See `docs/execution/VALIDATION_REPORT.json#final_project_financial_acceptance_20261206` and `docs/execution/VALIDATION_REPORT.json#terminal_production_acceptance_20261206`.
