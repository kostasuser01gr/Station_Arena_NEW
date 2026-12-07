# Multiplayer incident: room continuity

The production incident exposed an expired answer deadline while the room's live transport was still working. The old interface continued to offer submission. Participation, transport, room lifetime and round deadline are distinct.

- Unfinished rooms have a 24-hour recovery window from room creation or the last server-side round deadline, whichever is later. Reconnects do not delete, recreate or reset rooms. Expiration makes abandoned rooms unavailable without purging their attempts or identities.
- A live room whose participants all disconnect holds its current state; its Durable Object does not keep polling or progressing while empty. Once an authenticated member returns, expired rounds can resume. With at least one valid connected member, the alarm moves the round once after the deadline and a brief review interval.
- The room coordinator waits 90 seconds of observed host absence before choosing a current authenticated member. The D1 update checks the previous host and current membership/session, then records an ordered journal event. This grants no account or administration privilege.
- Server time drives the visible countdown. Deadline, membership and round guards remain on the server. Retries cannot add duplicate attempts, authority changes or round transitions. A transient socket failure can recover using bounded, foreground, read-only HTTP snapshots.
- The test-only clock and alarm controls are excluded from the deployable entrypoint. No database migration or new service is required. Production smoke and isolated live load verification are distinct from the synthetic Workerd and browser suites.
