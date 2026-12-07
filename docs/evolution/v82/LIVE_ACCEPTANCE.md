# Station Arena V8.2 terminal live acceptance
Accepted 2026-12-06 UTC. Production source `a440305aadc300d59abb6d9fa35b52a9ca67e59a`, frozen transfer SHA-256 `4b7f0a669be9304ed013d9da63e1d68a95b0b6506f97115409d909d583a6c241`. Prior browser/PWA/Workerd/frozen evidence is unchanged.

## Isolated production capacity — PASS
- Same Worker, D1 and Durable Object SQLite namespace. Temporary acceptance source `3032a59690d96e98d5fff54e1b05256e750aff11`; temporary version `f7431d03-4dc8-4c20-8776-3b06d6d89f05`, temporary deployment `e02db65f-4b84-49d4-9fad-29bbb9abc722`.
- First attempt failed before WebSocket handshake because the test client did not use the authorized network proxy. The next attained 25 sockets and convergence, but transport closed before the 10-minute target. Corrected the client to use that proxy and periodic WebSocket ping/pong; no relaxation of the Worker controls.
- Final production run: 25 independent sessions and distinct test profiles; all 25 simultaneously connected for **600,007 ms** after a deliberate reconnect. One lobby, 26 upgrades, 24 authoritative membership events, 25 renewed sessions, 105 HTTP requests, zero duplicate profiles, zero scores and zero outside-cohort participants. Measured end-to-end time 639,583 ms includes setup and cleanup.
- Test access retired. Independently verified 0 active test profiles, 0 remaining test sessions and 0 open test lobbies from the final run. Profiles remained explicitly classified as test and were suspended, not joined to real profiles. No real participant impersonation.
- Permanent V8.2 version `6268b960-3c25-49fd-a338-372718d45612` restored and verified at 100%, deployment `dd1988c7-7a27-48e0-a126-70d96d7b1d08`, no temporary secret binding. Health 200, isolated path denied. V7 version `967e6c2e-dd1d-42d0-b23c-e44dc7f30b29` retained and retrievable.
- D1 post-run: 571 historical attempts (baseline 571), 196 active questions, 621 options, 12 categories, 0 foreign-key violations. No question data or historical rows replaced.
- R23 financial admission PASS for the bounded work using existing resources. Account telemetry snapshot: 2,965 Worker requests, 0 Worker errors, 657,657 D1 rows read, 14,072 rows written and about 44.962 observed DO GB-s; delayed account telemetry is not a billing ledger. No paid resources, new subscriptions, upgrades, or new infrastructure.
- Capacity verification represents 25 concurrent synthetic clients in production, not 25 human users. No educational answers were submitted. Optional personal profile recovery retains its previously passed separate Chromium/WebKit/Workerd evidence.
- Independent Administration is not operational and remains a separate workstream; no participant or test grant acquired administrative rights.

Repository archival closure is a separate Git reference operation; do not infer it from this application evidence alone.

## Core closure — 2026-12-07

`CORE_PROJECT_DONE = TRUE` and `NEXT_CORE_EXECUTION = NONE`.

- The terminal revision of `main` is the commit that records this section. Its pre-closure head was `f4ec8e9e36332b1156d9a6a24d91705a6f925d07`. The tree outside `docs/` matches the accepted production source `a440305aadc300d59abb6d9fa35b52a9ca67e59a`.
- Cloudflare readback confirmed deployment `dd1988c7-7a27-48e0-a126-70d96d7b1d08` at 100% on version `6268b960-3c25-49fd-a338-372718d45612`. The active version has `ASSETS`, D1 `DB`, and SQLite Durable Object `ROOM_EVENTS` (`StationArenaRoomEvents`). V7 rollback version `967e6c2e-dd1d-42d0-b23c-e44dc7f30b29` remains retrievable with the same D1 and Durable Object bindings.
- The production health endpoint returned HTTP 200. The retired acceptance route denied unauthenticated access with HTTP 401. The active version has no `SA_V82_ISOLATED` binding. The script-level settings still list that secret by name. The acceptance record above documents zero remaining isolated test sessions and no scoring contamination.
- The [original frozen job log](https://github.com/kostasuser01gr/Station_Arena_NEW/actions/runs/47688847856/job/146206751265) confirmed SHA-256 `4b7f0a669be9304ed013d9da63e1d68a95b0b6506f97115409d909d583a6c241`. Live acceptance passed with 25/25 simultaneous clients for 600,007 ms, reconnection, 25 renewed sessions, and zero duplicate profiles. Historical integrity passed with 571 attempts, 196 active questions, 621 answer options, 12 categories, and zero foreign-key violations. R23 passed for the approved bounded scenario.

### Verified Git references

| Tag | Commit | Role |
| --- | --- | --- |
| `v7` | `36000dddac98b5a05701074148f84f1abfc05bc7` | Deployed V7 release source and retained rollback baseline |
| `v8` | `87469c80f5806ab45cb6ccd776da17aa5bc1daa7` | Frozen V8 development candidate |
| `v8.1` | `97fd125c61de54608b0c49ac5135f300b9efda2b` | V8.1 synthetic first-entry candidate |
| `v8.2` | `a440305aadc300d59abb6d9fa35b52a9ca67e59a` | Active production source |
| `v8.2-acceptance` | `3032a59690d96e98d5fff54e1b05256e750aff11` | Temporary isolated acceptance deployment source and archive anchor; also preserves `22fbb1e0f4dc06ace9b50016c2da2162aa2be329` |
| `archive/v8.2-archive-finalization` | `4b91fb6e5e476ecbb93e2fa0dc1e02bba002f4e7` | Historical archive workflow |

Git transport and the GitHub refs API independently returned the exact target of each tag. The deleted heads remain reachable from `main` or their verified archive anchor. The remaining branch inventory is `main` and the repository has zero open pull requests.

Removed branches

- `live-ack-upgrade-repair-20261206`
- `live-join-repair-20261206`
- `live-timeout-repair-20261206`
- `realtime-convergence-20261206`
- `synthetic-admission-approved-20261206`
- `terminal-acceptance-reconciliation-20261206`
- `v7-evolution`
- `v8-evolution`
- `v8.1-first-entry`
- `v8.2-open-registration`
- `v8.2-archive-finalization`
- `v8.2-isolated-acceptance`

### Independent ChatGPT Administration

Production acceptance remains pending. The isolated administration domain and its [4/4 synthetic result](https://github.com/kostasuser01gr/Station_Arena_NEW/actions/runs/47679067958/job/146175598487) are preserved. Completion requires an independently authenticated owner identity and a supported, authorized application invocation path for a positive administrative operation. The production application currently has no administrative adapter or route for that invocation. Participant administrative denial remains in effect.
