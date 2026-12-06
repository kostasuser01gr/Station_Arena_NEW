-- Additive, V6 rollback-compatible. No existing records changed.
CREATE TABLE IF NOT EXISTS recovery_credentials (
 player_id TEXT PRIMARY KEY NOT NULL REFERENCES players(id),
 verifier TEXT NOT NULL UNIQUE CHECK(length(verifier)=64),
 issued_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS recovery_budget (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 minute INTEGER NOT NULL, day INTEGER NOT NULL,
 minute_count INTEGER NOT NULL CHECK(minute_count BETWEEN 1 AND 25),
 day_count INTEGER NOT NULL CHECK(day_count BETWEEN 1 AND 250)
);
