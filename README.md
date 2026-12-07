# Station Arena Ω

Station Arena is the station's bilingual educational quiz and multiplayer practice workspace.

- [Production application](https://station-arena-new.kostasfoskolakis19.workers.dev/)
- [Accepted V8.2 source](https://github.com/kostasuser01gr/Station_Arena_NEW/tree/v8.2)
- [Production and rollback evidence](docs/evolution/v82/PRODUCTION_EVIDENCE.md) · [Live acceptance](docs/evolution/v82/LIVE_ACCEPTANCE.md)

V8.2 runs on the existing Cloudflare Worker with D1 and a SQLite Durable Object for room synchronization. The production capacity test used 25 independent isolated clients, not 25 human participants. First-name registration creates a new profile; a matching name never recovers an existing profile. Independent Administration is not a participant feature.

## Source and verification

- `src/`: React interface.
- `worker/`: API and real-time runtime.
- `public/`: public assets and offline fallback.
- `tests/` and `integration/`: synthetic fixtures and verification.
- `migrations/` and `deployment/`: retained schema and release inputs. Do not replay migrations against production or reuse another project's bindings.

Use the pinned Node and pnpm versions in the repository workflows. Install with a frozen lockfile, then run `pnpm run typecheck` and `pnpm run build` for frontend changes. Choose tests for the behavior changed. See the production evidence for the frozen release procedure; a frontend build alone is not a deployment.

Do not commit private question-bank inputs, answer keys, production secrets, or participant data. Earlier candidate decisions remain in Git and the versioned release records.
