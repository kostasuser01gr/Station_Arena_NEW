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
