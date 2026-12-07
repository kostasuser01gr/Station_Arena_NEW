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

## Index-range query pass: repeatable 25-client synthetic D1 comparison

Room snapshots now aggregate attempts only for the selected room using the
existing room-leading unique index. The membership check still guards the
projection and outer result; metadata, questions, points, and answered flags come
from one SQL statement. History and team item pagination now seek the existing
composite index using both cursor fields. No index migration, retained cache,
additional writes, or weakened cohort/authentication/consent checks. Team
aggregates and opt-in feed still refresh as before; deferring them without a
freshness contract could keep a withdrawn name visible.

The Workerd fixture replays the prior SQL against the same disposable D1 data
as the candidate, with 25 clients per side, 420 personal attempts per client,
two records per cursor timestamp, 420 team items, and three deterministic
cursor positions. It checks ordered response equality, zero measurement-path writes,
non-member denial, no-answer member handling, completed snapshot parity, and
records the actual D1 report and EXPLAIN plans. Reported row reads (not charges):

| Path | Cursor 20 before → after | Cursor 130 before → after | Cursor 300 before → after |
| --- | ---: | ---: | ---: |
| Room snapshot (repeated, same room) | 266875 → 5575 | 266875 → 5575 | 266875 → 5575 |
| Private history page | 11123 → 1124 | 8399 → 1150 | 4149 → 1150 |
| Team page including its existing aggregates | 16650 → 6675 | 14000 → 6775 | 9750 → 6775 |

The targeted sum is 864696 → 40374 observed rows across these repeated tests,
not a whole-application saving. The separate short-history mixed flow still
used 354 gateway requests/upgrades, observed 25407 D1 rows across gateway and
the two instrumented DOs, and passed 25-client recovery, history and scoring
checks (p95 88/191 ms for lobby notification/snapshot on that run). Prior mixed
samples were around 25.3–25.5k rows; do not infer a consistent total gain there.
Neither fixture is cloud billing or evidence of live provider admission.
Mandatory protected provider 25-client validation remains open.

References: [SQLite row-value cursor comparisons](https://www.sqlite.org/rowvalue.html#scrolling_window_queries),
[Cloudflare D1 result metadata](https://developers.cloudflare.com/d1/worker-api/return-object/).

## Five paired runs: synthetic resource evidence

Baseline application `e710ea21dacb794afdf14eafbefb99870587a35f`; query candidate
`ef4481738392d01583f59dd50dc3377c7971fbdc`. Both sides of the mixed replay used the
same updated **test-only** fixture/runner, same schema, deterministic fixture
contents and operation sequence, 25 users and the same match gates. The runtime
generates its own session IDs and clocks. Each replay opened a fresh non-persistent
D1 and two observed DOs, with side order alternating across five pairs. Timing and
read counts can vary with async/alarm interleaving. The forecast for a ten-minute
real provider run is not derived from this shortened replay.

| Mixed replay, per-run median / p95 / max | Baseline | Query candidate |
| --- | ---: | ---: |
| Observed total D1 rows read | 25224 / 25569 / 25569 | 24832 / 25212 / 25212 |
| Observed total D1 rows written | 776 / 776 / 776 | 776 / 776 / 776 |
| D1 statements | 1812 / 1812 / 1812 | 1812 / 1816 / 1816 |
| Gateway HTTP requests and upgrade attempts | 354 / 354 / 354 | 354 / 354 / 354 |
| Instrumented DO fetch and selected RPC entries | 120 / 120 / 120 | 120 / 120 / 120 |
| Internal match publish / lobby flush counts | 62 / 7 (all) | 62 / 7 (all) |
| Sum of D1 SQL execution ms | 137 / 212 / 212 | 149 / 152 / 152 |
| Storage growth via D1 size_after, bytes | 0 / 0 / 0 | 0 / 0 / 0 |
| Runner host user+system CPU seconds | 3.802 / 4.622 / 4.622 | 3.343 / 3.851 / 3.851 |
| Lobby notification p95 (ms) | 90 / 96 / 96 | 91 / 98 / 98 |
| Lobby snapshot p95 (ms) | 172 / 244 / 244 | 163 / 222 / 222 |

P95 uses nearest rank; with five samples it equals the observed maximum. The
five paired read counts were 25224→24832, 25569→24960, 25172→25212,
25204→24741, 25224→24670. One regressed; the median fell by 392 (about 1.6%).
SQL time median increased despite a lower maximum. Treat the mixed effect as
modest and noisy, not evidence of lower total provider costs or CPU.

D1 timing above is the sum of local SQL durations, not request wall time. Host
CPU includes the runner, Workerd, SQLite, setup and test instrumentation; it is
not per-request Worker CPU. Selected DO method counts are not billable invocation
counts, active GB-seconds, SQLite row counters or DO storage sizes. Neither side
adds indexes; identical writes and D1 bytes bound observed write/storage growth
for this fixture, not provider disk/cache effects. Do not assign zero to the
unmeasured billing metrics. Read [D1 result metadata](https://developers.cloudflare.com/d1/worker-api/return-object/)
and [Worker CPU profiling](https://developers.cloudflare.com/workers/observability/dev-tools/cpu-usage/).

Reproduction: materialize each pinned app source into a separate disposable directory,
use the same versions of `integration/arena-model-{fixture,workerd}.mjs` from this
commit on both sides, use the same pinned Miniflare (as in Workerd CI), run five
pairs with alternating order and save `1-before.json` through `5-after.json`. Use
Bash `TIMEFORMAT='%U %S'` with `time` to capture host CPU in equivalent `.cpu` files.
Then run `node integration/resource-mixed-summary.mjs <results-directory>`.
No provider credentials or connections are needed.

Keep authentication rechecks, meaningful presence leases and fresh opt-in team
reads. A further correlated team-lookup rewrite is not adopted on plan evidence
alone: test the full permission/aggregate path with measured D1 impact first.
No cache, index or materialized aggregate was added in this measurement pass.

The separate **data-heavy query proof** repeats the same three cursor positions
five times on a single read-only seeded database with 25 clients; no fixture
writes occur between sides. Each pair repeats 225 logical app operations as
900 SQL statements per side; the function-level harness does not issue gateway
requests or invoke DOs. Total reads were 864696→40374 in **each** pair, with
zero D1 writes and D1 bytes fixed at 3592192. Full ordered results matched.

For the room snapshot path, the per-window worst D1 SQL execution times across
15 windows had median/p95/max **3/9/9 → 1/2/2 ms** in this environment. The
per-window p95 of elapsed local binding calls had median/p95/max
**202.8/287.1/287.1 → 144.4/229.7/229.7 ms** (queueing and harness included).
History and team tail binding metrics are emitted per window; mixed SQL median
above prevents interpreting lower D1 read counts as universal latency gains.
SQLite plan probes and fixture writes are outside all reported read counts.

## Cohort summaries and the 25-client resource model

The team item joined/completed totals now reuse the active registry row already
looked up on the unique participant key. The item creator cohort, scope,
participation status, directory, opt-in feed, totals and session checks remain
authoritative and freshly read. No response format or cache changes. The
isolated D1 test had 50 synthetic profiles (open/declared cohorts, separate
provenance and suspended profiles), with 25 active callers per replay. Actual
ordered responses matched and suspended access was rejected. Results for
the same seeded database and same page per pair:

| Seeded items / page | D1 rows before → after | Statements per side | Writes |
| --- | ---: | ---: | ---: |
| 60 / first | 133638 → 117546 | 200 | 0 |
| 60 / cursor | 122703 → 108015 | 200 | 0 |
| 240 / first | 155608 → 136708 | 200 | 0 |
| 240 / cursor | 155671 → 136771 | 200 | 0 |

About 12% fewer observed D1 rows on these team-page batches. The query plans
removed two per-participant registry lookups while retaining the creator lookup.
This is a heavy team-specific fixture, not a reduction measured in a full match.

Sizing model (not provider quotes or per-user charges):

- Short mixed authenticated lifecycle: 354 application HTTP/upgrade attempts
  per run; after the room-query change five paired replays observed a median
  24832 D1 reads and 776 writes. Selected DO entry count was 120. It includes
  setup, actions, reconnect and score checks but not ten elapsed minutes.
- Ten-minute foreground lobby steady state: at 30s with 25 participants,
  budget approximately 500 scheduled lease attempts before jitter and
  reconnect. One initial lobby socket per client and five distinct dirty
  events fan out to at most 25 initial upgrades and 125 event-triggered
  snapshot reads before coalescing, for roughly 650 in this subtotal. Do not
  add that subtotal to 354; the buckets overlap. Additional match sockets,
  registration, actions, recovery and general app traffic are separate.
  Immediate reconnects, starts/timeouts and untrusted requests have no
  deterministic account-wide cap from this client model. No more aggressive
  heartbeat: the current 30s cadence preserves the 45s lease semantics.
- Growth sensitivity: indexed room projections are driven by that room's
  attempts, not unrelated personal history (see the 420-attempt-per-client
  paired proof). Subsequent Team pages still incur fresh cohort computations;
  the 60→240 item samples quantify this growth without marking it flat.
  Private history cursors use existing index boundaries. Private aggregates,
  participant identity and authorizations remain uncacheable across tabs.
- Device/browser reuse: retain public static assets and the public-only offline
  shell. Locale-only changes stay local and optional reads are bounded per tab.
  No verified win from an identity-bearing cross-tab cache, private PWA cache,
  new hot-path snapshot protocol, revoked access delay, or extra browser worker.
  Do not disable Worker-first routing on protected Previews to save requests.
  Cloudflare's native assets path and its separate Workers Cache facility have
  different [metering](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/);
  avoid a new cache layer to change that behavior.

Before cloud release, prove free-account entitlement and current usage with
reserve, protected ingress before Worker quota consumption, all alternative
URLs closed, genuine binding isolation, live 25-client behavior, and
same-state rollback/recovery. The model cannot admit a public or unverified
Preview. Independent Administration stays separate; only an authorized owner
authenticator and exact private adapter may close that gate. Stop speculative
optimization until provider admission or a new measured regression.
