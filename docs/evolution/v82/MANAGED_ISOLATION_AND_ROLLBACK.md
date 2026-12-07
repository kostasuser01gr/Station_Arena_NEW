# Station Arena: managed match isolation and rollback

NO-GO for production. The existing Worker still runs emergency source `4538a10505de03dbdd7541fe577d45ba1d91e20d`. The two successful baseline GitHub runs are retained in the execution trace. No provider write or test on the normal production D1 occurred.

## No-provision build

The alternate `cloudflare.arena-candidate.config.ts` selects the managed gateway and SQLite Durable Object with `SA_ARENA_MODEL=1` for a **credential-free dry run only**. It uses a fixed synthetic D1 sentinel distinct from all provider bindings; the normal Cloudflare config stays untouched. The schema remains at `deployment/arena-match-model.candidate.sql`, outside automatic migrations.

## Isolated controlled verification proposal

[Cloudflare Worker Previews](https://developers.cloudflare.com/workers/previews/resources/) support preview-specific bindings. On confirmed Free quotas and owner authorization, bind an empty isolated D1 and a preview-local Durable Object (no shared script name) under a privately authorized existing access mechanism. Do not copy the existing production D1 or bind the existing ROOM_EVENTS namespace. A [Worker Version URL](https://developers.cloudflare.com/workers/versions-and-deployments/version-urls/) alone is not isolation. Use explicit synthetic provenance, real managed browser behavior, 25 simultaneous authenticated connections for ten minutes, no scoring, no real participant data, and documented expiry/cleanup; stop at any unknown cost or quota. Do not create/reuse any test resources without verified scope and €0 conditions. The checked-in dummy configuration is not authorization or a ready hosted preview configuration.

## Rollback boundary

The in-memory rehearsal verifies additive DDL, pre-commit interruption rollback, legacy reads and unchanged history. It also reproduces a post-activation hazard: the old emergency runtime sees the legacy projection of a managed match without its authoritative managed phase. A code-only rollback after managed writes is **not admitted**. Before any activation, require a managed-aware compatibility release or tested quiescence strategy with a race-free write gate, while preserving historical rows, scores and sessions. Never work around this by dropping tables or restoring an earlier database over live data.

Vercel remains CANCELLED_BY_OWNER. Independent Administration remains separated from participant authentication.

## Provider disconnect investigation

Read-only namespace status grouping, 2026-12-07 00:00–12:40:13 UTC: 118 success; of 69 errors, 37 classified `clientDisconnected` and 32 classified `responseStreamDisconnected`. Splitting at the emergency activation timestamp (12:14:11.523 UTC), 68 disconnects occurred before activation (36 client, 32 response stream), and one client disconnect after; respectively 114 and four successful invocations. These aggregate statuses identify the transport termination category, not the initiating cause, a specific session, user impact, or proof that the incident is resolved. No exception/limit group was returned in this slice. Follow-up requires authorized request-level correlation or controlled failure reproductions; avoid collecting personal data.

## Adopted legacy rooms and synchronization

Pristine legacy lobbies can be adopted without editing the legacy room row. An existing active legacy match stays active and cannot be displaced by a managed match; once independently completed its managed projection can be reconciled without rewriting outcomes. The legacy advance guard is also inside the write predicate to close the adoption interleaving. Both lobby and active match host succession are exercised transactionally, including the 90-second grace and protection of legacy records. Natural foreground lobby propagation is bounded by the current 30-second heartbeat plus provider/browser delays; background/offline is not subject to that bound. The browser test records observed synthetic propagation separately from any real Cloudflare latency. Managed history navigation after storage loss and full live configuration verification remain open.
