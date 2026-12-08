-- NON-APPLIED CANDIDATE. No production migration is authorized from this file.
-- Existing rooms act as legacy/internal match identities; no history is backfilled or rewritten.
CREATE TABLE arena_lobbies (
  code TEXT PRIMARY KEY CHECK(length(code)=24 AND code NOT GLOB '*[^0-9a-f]*'),
  legacy_room_id TEXT UNIQUE REFERENCES rooms(id),
  owner_id TEXT NOT NULL REFERENCES players(id),
  state TEXT NOT NULL DEFAULT 'open' CHECK(state IN ('open','archived')),
  ready_epoch INTEGER NOT NULL DEFAULT 1 CHECK(ready_epoch>=1),
  revision INTEGER NOT NULL DEFAULT 0 CHECK(revision>=0),
  owner_seen_at INTEGER NOT NULL DEFAULT 0 CHECK(owner_seen_at>=0)
);
CREATE TABLE arena_lobby_members (
  lobby_code TEXT NOT NULL REFERENCES arena_lobbies(code),
  player_id TEXT NOT NULL REFERENCES players(id),
  ready_epoch INTEGER CHECK(ready_epoch>=1),
  ready_at INTEGER CHECK(ready_at>=0),
  PRIMARY KEY(lobby_code,player_id)
);
-- Supports the authenticated recovery list without scanning other participants’ memberships.
CREATE INDEX arena_lobby_members_by_player ON arena_lobby_members(player_id,lobby_code);
-- A short authenticated foreground lease, separate from long-lived sessions.
CREATE TABLE arena_lobby_presence (
  lobby_code TEXT NOT NULL,
  player_id TEXT NOT NULL,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  seen_at INTEGER NOT NULL CHECK(seen_at>0),
  PRIMARY KEY(lobby_code,session_id),
  FOREIGN KEY(lobby_code,player_id) REFERENCES arena_lobby_members(lobby_code,player_id)
);
CREATE INDEX recent_arena_presence_by_member ON arena_lobby_presence(lobby_code,player_id,seen_at);
CREATE TABLE arena_matches (
  id TEXT PRIMARY KEY REFERENCES rooms(id),
  lobby_code TEXT NOT NULL REFERENCES arena_lobbies(code),
  ordinal INTEGER NOT NULL CHECK(ordinal>=1),
  state TEXT NOT NULL CHECK(state IN ('playing','finished','abandoned')),
  target_rounds INTEGER NOT NULL CHECK(target_rounds BETWEEN 1 AND 5),
  UNIQUE(lobby_code,ordinal)
);
CREATE UNIQUE INDEX one_arena_match_in_play ON arena_matches(lobby_code) WHERE state='playing';
CREATE TABLE arena_match_round_lifecycle (
  match_id TEXT NOT NULL REFERENCES arena_matches(id),
  round INTEGER NOT NULL CHECK(round BETWEEN 1 AND 5),
  generation INTEGER NOT NULL DEFAULT 1 CHECK(generation>=1),
  phase TEXT NOT NULL CHECK(phase IN ('open','paused','review','sealed')),
  deadline INTEGER CHECK(deadline>0),
  CHECK((phase='open')=(deadline IS NOT NULL)),
  PRIMARY KEY(match_id,round)
);
CREATE TABLE arena_match_operations (
  lobby_code TEXT NOT NULL REFERENCES arena_lobbies(code),
  operation_id TEXT NOT NULL,
  actor_id TEXT NOT NULL REFERENCES players(id),
  fingerprint TEXT NOT NULL,
  match_id TEXT REFERENCES arena_matches(id),
  PRIMARY KEY(lobby_code,operation_id)
);
-- Separate idempotency ledger for managed round transitions. No session tokens are persisted.
CREATE TABLE arena_match_round_operations (
  match_id TEXT NOT NULL REFERENCES arena_matches(id),
  operation_id TEXT NOT NULL,
  actor_id TEXT NOT NULL REFERENCES players(id),
  fingerprint TEXT NOT NULL,
  next_round INTEGER NOT NULL CHECK(next_round BETWEEN 1 AND 5),
  next_generation INTEGER NOT NULL CHECK(next_generation>=1),
  next_phase TEXT NOT NULL CHECK(next_phase IN ('open','paused','review','sealed')),
  next_deadline INTEGER,
  applied INTEGER NOT NULL DEFAULT 0 CHECK(applied IN(0,1)),
  PRIMARY KEY(match_id,operation_id)
);
