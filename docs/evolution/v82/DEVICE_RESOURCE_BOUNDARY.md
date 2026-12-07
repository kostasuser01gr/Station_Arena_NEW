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
