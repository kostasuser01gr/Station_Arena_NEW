-- Explicit administrator-approved name variants; no public roster or name-only authentication.
CREATE TABLE IF NOT EXISTS participant_aliases (player_id TEXT NOT NULL REFERENCES players(id), alias_key TEXT NOT NULL CHECK(length(alias_key) BETWEEN 1 AND 96), PRIMARY KEY(player_id,alias_key));
