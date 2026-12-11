-- Additive, recipient-scoped invitation inbox. No historical data rewritten.
CREATE TABLE IF NOT EXISTS arena_invitations (
 id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=32),
 lobby_code TEXT NOT NULL CHECK(length(lobby_code)=24),
 epoch INTEGER NOT NULL CHECK(epoch>=1),
 inviter_id TEXT NOT NULL REFERENCES players(id),
 recipient_id TEXT NOT NULL REFERENCES players(id),
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL CHECK(expires_at>created_at),
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','accepted','dismissed')),
 UNIQUE(lobby_code,epoch,recipient_id),
 CHECK(inviter_id<>recipient_id)
);
CREATE INDEX IF NOT EXISTS arena_invite_inbox ON arena_invitations(recipient_id,state,expires_at,created_at DESC);
CREATE INDEX IF NOT EXISTS arena_invite_sender ON arena_invitations(inviter_id,created_at DESC);
