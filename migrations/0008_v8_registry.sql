-- V8 additive registry; no historical row update, no real roster or invitation data.
CREATE TABLE IF NOT EXISTS v8_participant_registry (
 player_id TEXT PRIMARY KEY NOT NULL REFERENCES players(id),
 state TEXT NOT NULL CHECK(state IN ('pending','active','suspended')),
 role TEXT NOT NULL CHECK(role IN ('member','operator')),
 created_at INTEGER NOT NULL CHECK(created_at>0),
 activated_at INTEGER,
 evidence_ref TEXT NOT NULL CHECK(length(trim(evidence_ref)) BETWEEN 1 AND 160),
 CHECK(state<>'active' OR activated_at IS NOT NULL)
);
CREATE TABLE IF NOT EXISTS v8_participant_aliases (
 alias_key TEXT NOT NULL CHECK(length(alias_key) BETWEEN 1 AND 96),
 player_id TEXT NOT NULL REFERENCES v8_participant_registry(player_id),
 PRIMARY KEY(alias_key,player_id)
);
CREATE INDEX IF NOT EXISTS v8_alias_player ON v8_participant_aliases(player_id);
CREATE TABLE IF NOT EXISTS v8_activation_invitations (
 player_id TEXT PRIMARY KEY NOT NULL REFERENCES v8_participant_registry(player_id),
 verifier TEXT NOT NULL UNIQUE CHECK(length(verifier)=64),
 issued_at INTEGER NOT NULL CHECK(issued_at>0),
 expires_at INTEGER NOT NULL CHECK(expires_at>issued_at)
);
CREATE TABLE IF NOT EXISTS v8_activation_budget (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 minute INTEGER NOT NULL,
 day INTEGER NOT NULL,
 minute_count INTEGER NOT NULL CHECK(minute_count BETWEEN 1 AND 25),
 day_count INTEGER NOT NULL CHECK(day_count BETWEEN 1 AND 250)
);
