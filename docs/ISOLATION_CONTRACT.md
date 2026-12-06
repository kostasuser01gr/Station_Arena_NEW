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

1. Independently confirm Workers Free and conservatively bounded current account-wide remaining Workers, D1 and Durable Object quotas; no billing changes or paid resources. Read-only provider inventory found 5 D1 databases, 8 Workers, a configured workers.dev subdomain, and neither proposed target name present. Billing readback was blocked by connector scope. Recheck immediately before a cloud write.
2. Complete semantic typecheck, reproducible frozen-lockfile frontend build, content approval/coverage, and local/browser acceptance.
3. Create only the new D1 and read back its exact name, UUID, and empty application schema. Never apply migrations to an existing app database. Apply `0000_isolation.sql` first, then `0001.sql`, `0002.sql`, additive `0003_daily_budget_day.sql`, and additive `0004_room_event_journal.sql`; verify identity and fresh schema. The index preserves the existing daily activity policy and all records; the journal provides atomic metadata-only room revisions. Abort if any check fails. The isolation migration rejects databases with existing application tables; it is not permission to probe or migrate the old database. No legacy data is required.
4. Create only the new Worker, with binding `DB` referencing the verified fresh UUID, and new static assets. Route `/api/*` to the Worker before SPA fallback. Enable only the new workers.dev hostname; no custom domains or existing routes. No other service bindings except the explicitly authorized same-Worker SQLite room event namespace. Verify its new identity, class and SQLite storage; never reuse an existing namespace. No production secrets copied. Verify resulting binding and URL via provider readback before traffic testing. Never use an existing Worker as the upload destination.
5. Use synthetic participant and question fixtures only for initial live tests. Test 25 concurrent clients within the remaining verified quotas. Import approved private content into the new database only; never commit private content or participant credentials to public GitHub.
6. Read back deployed commit, assets, bindings, data isolation, HTTPS, and release evidence. No successful local test substitutes for a real Cloudflare deployment test.

## Defense in depth

Each API request checks a deployment-specific D1 identity row before application data is accessed. Missing, foreign, or invalid identity fails closed with 503. The initial identity migration rejects an occupied legacy database. This is a supplementary runtime guard; the actual provider UUID/name and authorization checks are mandatory, since an identity marker is not cryptographic proof of a physical database's identity. Static assets have no database dependency. This adds one indexed identity lookup per API request; include it in quota estimates.

Official references: https://developers.cloudflare.com/d1/platform/limits/ ; https://developers.cloudflare.com/workers/static-assets/binding/ ; https://developers.cloudflare.com/workers/static-assets/routing/single-page-application/ .
