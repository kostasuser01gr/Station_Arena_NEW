-- Verified private archive association only; no historical rows moved or classified.
CREATE TABLE IF NOT EXISTS v8_legacy_links (
 legacy_player_id TEXT PRIMARY KEY NOT NULL REFERENCES players(id),
 registry_player_id TEXT NOT NULL REFERENCES v8_participant_registry(player_id),
 operation_id TEXT NOT NULL,
 proof_hash TEXT NOT NULL CHECK(length(proof_hash)=64),
 linked_at INTEGER NOT NULL,
 UNIQUE(registry_player_id,operation_id),
 CHECK(legacy_player_id<>registry_player_id)
);
CREATE INDEX IF NOT EXISTS v8_legacy_owner ON v8_legacy_links(registry_player_id,legacy_player_id);
