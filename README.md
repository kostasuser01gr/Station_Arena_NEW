# Station Arena — Cloud release candidate (NO_GO)

The Figma Make React/TypeScript source export is the frontend baseline. This isolated candidate adds a Cloudflare-compatible Worker API, SQLite/D1 schema, protected question loading, server sessions, solo practice, exams, 25-member rooms, scoreboards and local automated tests. No cloud resources were created. The required new Worker is `station-arena-new`, and its required fresh D1 is `station-arena-new-db`; see `docs/ISOLATION_CONTRACT.md`. No production deployment exists for this candidate.

## Boundaries

- `src/`: frontend. Browser receives authorized public question fields only; real answer data is not bundled.
- `worker/index.mjs`: Fetch handler; requires D1 binding `DB`. Optional static asset binding `ASSETS` serves a separately verified frontend build.
- `migrations/`: fresh isolated D1 schema, beginning with `0000_isolation.sql`; never apply to an unrelated database.
- `tests/`: synthetic local test fixtures; no real user data.
- `scripts/`: offline private seed and participant preparation. Outputs are confidential; do not commit them.
- `docs/`: release status, evidence, and configuration contract.

`pnpm-lock.yaml` is retained from the Figma export. The frontend build and semantic typecheck require its dependencies. The container used to prepare this candidate had no npm cache or registry DNS connectivity; `npm run build` exited 127 (`vite: not found`). Node's built-in test runner works without installing packages. Run `node --test tests/*.test.mjs` in Node 22.16+ for the local backend tests. These tests are not Cloudflare runtime or browser tests.

No approved private question bank or participant credentials are shipped in this source-only archive. Separately delivered candidate questions are Greek-language drafts, disabled until operational approval. The manual UI is intentionally unavailable. This is not a production-ready release.

Before any remote resource creation or publishing: verify plan and account usage, confirm authorization to publish code, complete question review, build and test frontend, verify configuration in the actual Cloudflare tooling, stage with synthetic data, run real 25-client tests, validate access controls and resource consumption, then independently read back production. Do not enable billing or use existing unrelated resources.

## Repository import status

Import in progress: this initial checkpoint is not a complete source migration. RC3 archive SHA-256: `b35b0d929d149126843b150f6010ad88b9ff4a073ff0499dc890ccde133af963`. Production remains blocked until source integrity, CI, content, billing and live acceptance gates pass.
