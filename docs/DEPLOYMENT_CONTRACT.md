# Cloudflare deployment contract — pending acceptance

This project does not ship an invented D1 UUID, active cloud resource, API token, or claimed valid deployment config. The repository now includes a provider configuration and credential-free CI dry-run path; provider binding and live admission remain pending. The following binding contract must be satisfied by the actual staging/production configuration:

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
| Secret handling | no participant credentials; opaque session cookie and server-only hash |

No paid services, AI API, R2, KV, Durable Objects, custom domain, scheduled cloud jobs, or additional subscriptions are required by the current candidate. Do not create any resource until the actual plan, quotas and provider configuration are verified. Test staging on synthetic data only. Private content must be explicitly approved and imported server-side, never via frontend or public GitHub. Do not enable billing, upgrade a plan, or alter unrelated deployments.

Rollback: preserve the original Figma export and prior production; a new release must be separately deployed and validated before replacing anything. Record Git commit SHA, configuration and migration hashes, provider resource IDs, deployment URL, test results and recovery procedure; never treat this document as deployment evidence.

Mandatory additional isolation contract: `docs/ISOLATION_CONTRACT.md`.

Security routing requirement: configure the actual deployment so the Worker handles **all HTML navigations and `/api` plus `/api/*`**, not only API requests. Static assets may be served directly only if equivalent security headers are enforced. The supplied `public/_headers` is a defense-in-depth policy for Cloudflare static asset responses; Worker-generated responses enforce their own headers. HTML is no-store and hashed static assets retain provider cache behavior. `style-src 'unsafe-inline'` is intentionally limited to styles for the existing React inline layout values; scripts are same-origin only. Verify these headers on the real deployment before acceptance.

Participant admission: the application accepts exactly one field, a name, without any invitation or external account. The name is an unverified display label, never a lookup key for existing profiles. A fresh browser session creates a new random participant ID and a server-generated opaque cookie using the existing 24-hour session lifetime. An authenticated GET /api/me renews that same session when at most 12 hours remain. The conditional database update never revives expired, revoked or inactive sessions. Ordinary profile reads outside that window do not write to D1. No name-based recovery or new authentication factor is introduced. Existing valid sessions and records are retained; equal names do not merge records. Lost/expired cookies cannot recover previous private history by name. No participant administrative privileges or confidential records are available. The legacy token_hash column retains a random unused hash for schema compatibility; the unapproved alias migration is excluded from active source because the new database has never been provisioned; its original bytes remain in Git history. The existing daily budget table is reused for a bounded admission guard of 250 distinct daily activity/registration entries. This is a conservative safety guard, not a Cloudflare quota measurement. Only training content explicitly cleared for unrestricted name-only entry may be enabled; confidential records and the private manual remain excluded. Real content import and deployment remain gated. No existing data is deleted.

Read-only live smoke harness: `scripts/production-smoke.mjs` checks exactly four GET requests against the independently read-back isolated Worker hostname, rejects redirects and unrelated origins, validates HTML and API security headers, D1 health, the exact API boundary and unauthenticated profile denial. The command-line entry is disabled unless explicit live execution approval is supplied after the existing gates. Synthetic tests exercise the real Worker handler without contacting Cloudflare. A smoke PASS cannot establish release identity: independently read back the provider Worker version, commit and D1 binding as required by the existing release acceptance gate.

## Provider-independent preparation

`cloudflare.config.ts` declares only the isolated Worker and D1 binding, with a mandatory externally supplied UUID, worker-first routing and SPA assets. `deployment/vite.config.ts` is used only in the disposable Cloudflare build copy. The pinned CF release-candidate toolchain dry-run uses a generated synthetic UUID, no credentials and `--no-provision`. It must never be treated as a production build or provider readback. The main application frozen lockfile remains unchanged; final Cloudflare toolchain lock and actual provider configuration must be independently verified before release.

`scripts/private-content-import.mjs` is an operator-only library (no public endpoint). Validate private bank/index hashes against trusted records, stage exact immutable rows disabled in atomic batches, reject conflicting IDs, and verify complete version before activation. Approval must be supplied separately for the exact version and all reviewed IDs, including permission for name-only distribution. Activation and rollback each use a guarded single SQL statement over the entire version. Rollback disables exact matching rows, preserving all history and never deleting or overwriting content. The provider adapter and live import remain gated; synthetic tests do not establish Cloudflare authorization. No private data belongs in GitHub or public Actions artifacts.
