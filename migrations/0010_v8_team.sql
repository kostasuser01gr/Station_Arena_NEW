-- V8 collaboration. No employee roster, activity, or synthetic rows seeded.
CREATE TABLE IF NOT EXISTS v8_team_items (
 id TEXT PRIMARY KEY NOT NULL,
 audience TEXT NOT NULL CHECK(audience IN('real','test')),
 kind TEXT NOT NULL CHECK(kind IN('goal','challenge','activity','announcement')),
 title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 120),
 description TEXT NOT NULL CHECK(length(description)<=800),
 target INTEGER NOT NULL CHECK(target BETWEEN 0 AND 250),
 state TEXT NOT NULL DEFAULT 'open' CHECK(state IN('open','closed')),
 creator_id TEXT NOT NULL REFERENCES v8_participant_registry(player_id),
 create_hash TEXT NOT NULL CHECK(length(create_hash)=64),
 created_at INTEGER NOT NULL,
 revision INTEGER NOT NULL DEFAULT 0 CHECK(revision>=0),
 closed_at INTEGER,
 CHECK((kind='announcement' AND target=0) OR (kind<>'announcement' AND target>0)),
 CHECK((state='open' AND closed_at IS NULL) OR (state='closed' AND closed_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS v8_team_items_audience ON v8_team_items(audience,created_at DESC,id DESC);
CREATE TABLE IF NOT EXISTS v8_team_participation (
 item_id TEXT NOT NULL REFERENCES v8_team_items(id),
 player_id TEXT NOT NULL REFERENCES v8_participant_registry(player_id),
 joined_at INTEGER NOT NULL,
 completed_at INTEGER,
 share INTEGER NOT NULL DEFAULT 0 CHECK(share IN(0,1)),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),
 PRIMARY KEY(item_id,player_id),
 CHECK(completed_at IS NULL OR completed_at>=joined_at),
 CHECK(share=0 OR completed_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS v8_team_participation_player ON v8_team_participation(player_id,item_id);
CREATE TABLE IF NOT EXISTS v8_team_operations (
 player_id TEXT NOT NULL REFERENCES v8_participant_registry(player_id),
 operation_id TEXT NOT NULL,
 item_id TEXT NOT NULL REFERENCES v8_team_items(id),
 request_hash TEXT NOT NULL CHECK(length(request_hash)=64),
 applied_revision INTEGER NOT NULL CHECK(applied_revision>=0),
 created_at INTEGER NOT NULL,
 PRIMARY KEY(player_id,operation_id)
);
