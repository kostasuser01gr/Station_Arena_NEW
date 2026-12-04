# Cloudflare deployment contract — pending acceptance

This project does not ship an invented D1 UUID, active cloud resource, API token, or claimed valid deployment config. Cloudflare `cf` is not present locally, so the exact provider configuration has not been generated or validated. The following binding contract must be satisfied by the actual staging/production configuration:

| Requirement | Value |
|---|---|
| Worker module | `worker/index.mjs` (ES module Fetch handler) |
| Static asset directory | `dist/` from a verified frontend build |
| D1 binding | `DB`, `station-arena-new-db`, new isolated verified-free database |
| Asset binding | `ASSETS` |
| API routing | `/api/*` must be handled by the Worker, never SPA fallback |
| SPA routes | static assets / single-page fallback |
| Worker name | `station-arena-new` (new resource only) |
| Migration baseline | `0000_isolation.sql`, `0001.sql`, `0002.sql` in that order (fresh database only) |
| Public host | new Worker-specific free provider hostname after billing and deployment gates |
| Secret handling | no tokens in source; participant access codes generated privately; hash stored in D1 |

No paid services, AI API, R2, KV, Durable Objects, custom domain, scheduled cloud jobs, or additional subscriptions are required by the current candidate. Do not create any resource until the actual plan, quotas and provider configuration are verified. Test staging on synthetic data only. Private content must be explicitly approved and imported server-side, never via frontend or public GitHub. Do not enable billing, upgrade a plan, or alter unrelated deployments.

Rollback: preserve the original Figma export and prior production; a new release must be separately deployed and validated before replacing anything. Record Git commit SHA, configuration and migration hashes, provider resource IDs, deployment URL, test results and recovery procedure; never treat this document as deployment evidence.

Mandatory additional isolation contract: `docs/ISOLATION_CONTRACT.md`.
