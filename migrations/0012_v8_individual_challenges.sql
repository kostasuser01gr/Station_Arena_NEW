-- Individual challenge lifecycle. No existing records mutated.
CREATE TABLE IF NOT EXISTS v8_individual_challenges (
 id TEXT PRIMARY KEY NOT NULL,
 player_id TEXT NOT NULL REFERENCES players(id),
 operation_id TEXT NOT NULL,
 target INTEGER NOT NULL CHECK(target BETWEEN 1 AND 50),
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL CHECK(expires_at>created_at),
 UNIQUE(player_id,operation_id)
);
CREATE INDEX IF NOT EXISTS v8_challenge_owner_created ON v8_individual_challenges(player_id,created_at DESC,id DESC);
