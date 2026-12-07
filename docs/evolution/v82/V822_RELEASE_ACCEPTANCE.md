# Station Arena V8.2.2 release acceptance

Accepted release evidence as of 2026-12-07 UTC. V8.2.2 corrects the confirmed accessibility findings on [V8.2.1](V821_PRODUCTION_READBACK.md). The accepted application source is `a7b4cbc6d7c29420a01e52b0c8727be5ef0c3562`, the target of release tag `v8.2.2`.

## Accessibility

- Shared text tokens corrected the sidebar labels and Learn card numerals. Sidebar supporting text now measures 6.95:1 against the standard sidebar. The light theme received darker text accents and progress fills. The affected progress fill/track pairs meet 3:1 across the four themes. Public entry uses a discernible control boundary and visible focus.
- Each progress bar has a localized accessible name and a valid range and value. The route wrapper is a named region. Registration and recovery link status-specific validation errors to the field and announce failures. The closed mobile menu is excluded from keyboard navigation, focus enters on open, and Escape restores focus.
- The frozen assets passed 106 axe-core 4.11.4 scans with zero automated WCAG 2.2 A/AA rule violations. The scans covered all nine signed-in screens in Greek and English in dark, light, OLED and high-contrast themes at desktop width, all nine per language in dark mode at 320 CSS px, and Greek and English public entry and recovery. Public and synthetic Home contrast items flagged as inconclusive remain scoped for manual review.
- Affected Chromium and WebKit regression passed on the frozen assets in both languages and across 320, 375, 390, 430, 768, 1024, 1440 and 1920 CSS px. It covered first-name-only registration, invalid input and error announcements, optional recovery, recognizing the same synthetic session on reload, role and progress semantics, keyboard focus, the command dialog, and mobile menu focus. A Chromium accessibility tree exposed the named region and localized progress bars. The online status updated through its status role. Sampled registration, recovery, mobile menu and dialog touch targets were at least 24 × 24 CSS px.
- Fresh production checks verified the public Greek and English entry and recovery states with zero automated violations. The signed-in audit used the exact frozen assets and a local fixture. Full WCAG 2.2 AA conformance and real screen-reader behavior have not been accepted.

## Freeze, production and R23

- No-provision dry run and frozen round trip passed. Transfer SHA-256 `b55e7280f984f8257432da23f3a88e213f88ae99a977a684e3a01270c548ebc6` covers 11 files and 511,754 bytes. Worker SHA-256 `91b8d2b6d723a58cd093ffc585cd991af820796ea632504e64388d83d8064c2d` matched both the rebuilt V8.2.1 bundle and the production Worker module. Only the HTML and hashed CSS/JS assets changed.
- Deployment `476e184c-f469-485d-8d7e-62462ad6ba6b` routes 100% to version `2a98192d-ae38-4556-b6e3-f355bea79edc`. Readback matched the V8.2.1 Worker ETag, ASSETS, D1 and SQLite Durable Object binding identities, routing, runtime settings and exports. Initial staging version `71cae3d3-52a9-4802-9676-865a2bcc9a2d` received no traffic. The final version preserves the active runtime header configuration.
- Live HTML, CSS, JS, manifest, public offline shell and service worker matched the frozen bytes. Health returned 200, anonymous profile access returned 401, and the HTML retained no-store and baseline security headers. V8.2.1 rollback version `59e774f8-280d-4c1a-b610-14cf4c5e7490` remains retrievable.
- R23 passed within the approved project-attributable method. The change used the same Worker, D1 and Durable Object, with no paid provisions, billing changes, migrations, production participant writes, or new load test. Account inventory was stable at nine Workers, six D1 databases, and five Durable Object namespaces. The delayed UTC-day readback after promotion showed 118 Worker requests, zero Worker errors, 1,376 D1 rows read and zero rows written. No DO group was returned in that window. Current account-wide billing remains outside this scoped determination.

## Residual acceptance

| Gate | State | Required evidence |
| --- | --- | --- |
| Genuine returning-participant continuity | NOT OBSERVED | An authorized returning participant using their own existing session and seeing their prior profile and progress. |
| Update of an existing PWA on a physical device | NOT OBSERVED | An authorized pre-update installation and observed refresh from that installed app on the device. |
| Assistive-technology accessibility | OPEN | Direct manual checks with a real screen reader and supported devices. Automated accessibility trees, keyboard checks and synthetic inputs establish only the verified browser scope. |
| Independent Administration | BLOCKED | The unchanged isolated domain retains 4/4 synthetic results. Cloudflare Access is disabled. Production has no independently owner-authenticated application adapter or invocation. Positive acceptance requires a supported owner identity and authorized, application-specific operation plus verification that ordinary participants are denied. |

Release archival is verified against the GitHub refs. The terminal inventory is `main`, seven retained historical tags plus `v8.2.2`, and zero open pull requests. The successor branch head is reachable from `main` after fast-forward.

## Residual execution follow-up — 2026-12-07 UTC

Cloudflare still routes 100% to version `2a98192d-ae38-4556-b6e3-f355bea79edc` under deployment `476e184c-f469-485d-8d7e-62462ad6ba6b`. The V8.2.1 rollback version remains retrievable, and the eight Git tag targets remain verified. The V8.2.2 technical and archival evidence, including the 106 automated accessibility scans, is preserved.

| Gate | Result | Follow-up evidence |
| --- | --- | --- |
| Genuine returning-participant continuity | NOT OBSERVED | The owner confirmed that no eligible returning participant is available. The previously accepted synthetic continuity evidence retains its original scope. |
| Update of an existing PWA on a physical device | NOT OBSERVED | The owner confirmed that no qualifying pre-update installation is available for observation. The frozen manifest and service worker evidence retains its original scope. |
| Manual contrast | DEFECT CONFIRMED, LOCAL CORRECTION VERIFIED | On the frozen V8.2.2 assets, rendered light-theme profile initials measured 1.67:1, including the visible Profile settings control. The local successor commit `fd419187c732617ff12ac73d2ce63963869b8ea3` corrects their foreground through a shared token. Its frozen assets measured 5.02:1 in light mode at the header, sidebar, settings and mobile header. Dark, OLED and high-contrast variants measured 6.73:1, 8.29:1 and 9.70:1 respectively. Typecheck, build, no-provision preflight and frozen round trip passed. Transfer SHA-256 `fc993b67d150220cfc460c3035f49f8a636679ab5a16d134f811d558866de2bc`. The candidate remains local and production remains on V8.2.2. |
| Other sampled contrast items | PASS within the manual scope | Public objective text measured 5.30–8.97:1 and both Home goal-ring text elements met their thresholds. At 320 CSS px, sampled Home and Profile mobile navigation text had a minimum of 5.53:1 and remained hit-testable. The brand glyph is a logotype. |
| Manual assistive-technology accessibility | NOT VERIFIED | Native VoiceOver launched on macOS, but its last-phrase interface timed out and no caption window exposed a test announcement through native accessibility. Screen-capture permission was unavailable. The temporary session was closed and the original off state was restored. Browser semantics and automation remain separate evidence. |
| Independent Administration | BLOCKED | The 4/4 isolated domain tests and the deployed participant denial boundary remain intact. Cloudflare Access is disabled. Production has no independently enrolled owner credential or owner-authorized adapter. No positive invocation or new adapter authorization test is available. |

### Minimum independent Administration design

A candidate design uses the existing Worker and D1. The owner enrolls a WebAuthn credential through an independently verified ceremony. The adapter pins the approved credential and public key to the Station Arena origin and relying-party ID. It verifies user presence and verification, the signature, and a short-lived challenge bound to the exact operation, target, request digest and operation ID. Provider access and participant sessions convey no application-level owner authority. [WebAuthn platform documentation](https://developer.mozilla.org/en-US/docs/Web/API/Web_Authentication_API)

Limit the first adapter to one approved operation in the [isolated domain](../../../admin/v8-domain.mjs), such as closing a designated test-scope team item. Use a typed request and server-selected scope and attribution. The [existing participant boundary](../../../worker/v8-team.mjs) continues to deny administrative mutations. The domain's revision check and atomic D1 receipt support replay-safe data changes. The adapter still needs a durable link from the authenticated owner to that receipt without recording credentials or assertion contents.

Release admission requires verified owner enrollment, authority for the exact adapter and test target, a durable audit receipt, and evidence that the operation succeeds for the owner and fails for participant-only, wrong-credential, wrong-origin, expired, payload-substituted and replayed requests. Verify the approved test mutation and its receipt by readback and confirm historical integrity and bounded R23 cost before positive acceptance. This design requires no new provider service. Its cost and operational acceptance depend on the actual implementation and admission evidence. Total project acceptance remains open.
