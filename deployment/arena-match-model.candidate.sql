-- NON-APPLIED CANDIDATE. No production migration is authorized from this file.
-- Existing rooms act as legacy/internal match identities; no history is backfilled or rewritten.
CREATE TABLE arena_lobbies (
  code TEXT PRIMARY KEY CHECK(length(code)=24 AND code NOT GLOB '*[^0-9a-f]*'),
  legacy_room_id TEXT UNIQUE REFERENCES rooms(id),
  owner_id TEXT NOT NULL REFERENCES players(id),
  state TEXT NOT NULL DEFAULT 'open' CHECK(state IN ('open','archived')),
  ready_epoch INTEGER NOT NULL DEFAULT 1 CHECK(ready_epoch>=1),
  revision INTEGER NOT NULL DEFAULT 0 CHECK(revision>=0)
);
CREATE TABLE arena_lobby_members (
  lobby_code TEXT NOT NULL REFERENCES arena_lobbies(code),
  player_id TEXT NOT NULL REFERENCES players(id),
  ready_epoch INTEGER CHECK(ready_epoch>=1),
  ready_at INTEGER CHECK(ready_at>=0),
  PRIMARY KEY(lobby_code,player_id)
);
CREATE TABLE arena_matches (
  id TEXT PRIMARY KEY REFERENCES rooms(id),
  lobby_code TEXT NOT NULL REFERENCES arena_lobbies(code),
  ordinal INTEGER NOT NULL CHECK(ordinal>=1),
  state TEXT NOT NULL CHECK(state IN ('playing','finished','abandoned')),
  target_rounds INTEGER NOT NULL CHECK(target_rounds BETWEEN 1 AND 20),
  UNIQUE(lobby_code,ordinal)
);
CREATE UNIQUE INDEX one_arena_match_in_play ON arena_matches(lobby_code) WHERE state='playing';
CREATE TABLE arena_match_round_lifecycle (
  match_id TEXT NOT NULL REFERENCES arena_matches(id),
  round INTEGER NOT NULL CHECK(round BETWEEN 1 AND 20),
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
