# Station Arena: device resource boundary

This change controls only optional authenticated preference reads in the foreground
tab. Normal retains the 30-second floor; Economy applies a 120-second floor
when the browser reports Save-Data and a 2–10 minute cooldown on 429/503.
Offline and hidden tabs do not issue these reads. The next eligible foreground
event resumes them; there is no background polling or added telemetry. Essential
session, progress, scoring, multiplayer presence and reconnection are unchanged.

The four focused tests include a deterministic 25-tab, nine-event comparison:
225 optional reads in Normal versus 75 with Save-Data, a 66.7% reduction for this
fixture. These are client admission counts, not actual Cloudflare requests,
storage usage, WebSocket throughput or device battery measurements.

Existing baseline: public-only offline shell and device preferences, local UI
analytics over server-confirmed attempts, event-triggered managed-lobby snapshots
and bounded retry, recoverable session and room continuity, and server authority
for outcomes. The offline shell deliberately carries no protected bank, answer
keys, identity data, or progress. No draft or score is newly persisted offline.
Separate approval for a precisely identified offline-safe content artifact and
an idempotent, identity-bound protocol are needed before persisting any private
education locally or replaying writes. Browser hints are not a quota or billing
meter. Do not rely on peer relays, runtime code execution on participant devices,
or a public Preview to fill this gap.

Provider release remains NO-GO: reducing valid client traffic does not block
anonymous requests before the shared Workers quota is consumed, establish the
current plan, verify independent state, or substitute for live 25-client and
same-state rollback/recovery evidence. Preserve emergency protection and PR #5
in draft. No production changes are performed by this change.

## Whole-application operation inventory

| Class | Operations and source of truth |
| --- | --- |
| DEVICE_LOCAL | Navigation and search, rendering/localization, timers displayed from server timestamps, learning recommendations, recent-activity analytics and presentation, local filters, bookmarks, theme/locale display, explicit download of one's confirmed progress. Browser computes presentation only. |
| DEVICE_CACHED | Public static assets and narrowly scoped public PWA offline shell, device preferences and per-profile room locator. These values never authorize access. No private API caching, answer keys, protected educational exports, shared browser identity or persisted authentication data managed by JavaScript. |
| CLOUD_AUTHORITATIVE | Registration staging uses cookies; login, logout, session renewal, issuance/exchange/revocation for recovery, profile bootstrap, preferences, approved question selection, practice/exam starts and answers, score/attempt writes, history, activity/resume, individual challenges, team directory/aggregates/pagination/participation, archived lobby recovery. Health and capability endpoints also involve backend checks. Older/inapplicable APIs and member administrative mutations remain denied. |
| REALTIME_COORDINATION | Room creation/adoption/membership, lobby snapshots and presence leases, readiness, rematch, round transitions, multiplayer answers, WebSocket upgrade/reconnect, Durable Object invalidation and alarm, history retention and session revocation fanout. Identity, deadlines, eligibility, scoring, and exact match/round generations stay authoritative. WebSocket hibernation is already enabled via acceptWebSocket; foreground invalidation snapshots never write presence. |
| DEFERRED_SYNCHRONIZATION | Optional preference reads yield to offline/hidden status, Save-Data and 429/503. Existing explicit idempotent retry preserves the pending operation ID where supported (settings/team). Reconnect reads the authoritative room rather than replaying unauthorized actions. No blind write queue, persistent offline score, or peer-to-peer requirement. |
| UNNECESSARY_CLOUD_OPERATION | Locale-only Profile changes sent two redundant GETs (history + active activities); fixed by device-side re-rendering and error translation. Successful rejoin with no membership change sent a redundant DO invalidation; fixed while retaining authentication, snapshot response and actual join notifications. |

Source boundaries: `src/App.tsx`, `src/app/AppContext.tsx`, `src/features`, `public/sa-offline-sw.js`, `worker/index.mjs`, `worker/v82-open.mjs`, `worker/v8-{personal,activity,team,legacy}.mjs`, `worker/{arena-lobby-api,arena-match-store,realtime}.mjs`. Audit priorities: (1) remove duplicate broadcasts without altering presence or auth; (2) keep locale-only changes and stale preference rejection on-device; (3) measure team aggregate cost and recurring authenticated lease costs before changing payload/lease semantics. A 30-second lease cadence in a 10-minute 25-client session is about 500 lease attempts if all clients stay foreground; this is a planning estimate, not measured provider metering. Do not trade session/identity or context freshness for same-tab or cross-tab caching. No need for persistent queues, background browser computation or other services without a demonstrated contract and supported scope.

## Metered 25-client managed workload: before and after the replay fix

Identical scenario with synthetic registration, lobby join/readiness, mixed HTTP + WebSockets, 25 idempotent rejoin attempts, five observed transitions, scoring, empty-round pause, and reconnect. Direct D1 fixture setup, verification probes, and teardown are excluded. Frame bytes are application payload, not wire bytes. Background scheduling/query mix can vary between runs: no general claims about row-count savings, CPU, billing, client battery or every possible application route.

| Measure | Before | After |
| --- | ---: | ---: |
| App gateway requests (GET + POST + upgrade) | 354 | 354 |
| Gateway D1 statements/read rows/write rows | 1546 / 20229 / 763 | 1546 / 20409 / 763 |
| Lobby DO invalidations specifically from 25 no-op rejoin attempts | 25 | 0 |
| Lobby DO observed D1 read rows | 930 | 830 |
| Match DO observed D1 read/write rows | 4293 / 13 | 4254 / 13 |
| HTTP response body / received WS payload bytes | 93759 / 117866 | 93762 / 116166 |
| Synthetic lobby event / snapshot p95 | 90 / 192 ms | 89 / 187 ms |

The verified saving is 25 unnecessary DO invalidations in this scenario, not a reduction in bidirectional Worker traffic or a guarantee of billed savings. Production quota, billing and signed provider records remain unverified. Provider scope remains closed; Independent Administration still requires its own authenticated invocation, not a participant session.
