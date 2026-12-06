-- V8 private preferences and bounded operation receipts; no changes to historical data.
CREATE TABLE IF NOT EXISTS v8_preferences (
 player_id TEXT PRIMARY KEY NOT NULL REFERENCES players(id),
 locale TEXT NOT NULL DEFAULT 'el' CHECK(locale IN ('el','en')),
 theme TEXT NOT NULL DEFAULT 'dark' CHECK(theme IN ('light','dark','oled','contrast')),
 daily_goal INTEGER NOT NULL DEFAULT 5 CHECK(daily_goal BETWEEN 1 AND 50),
 avatar TEXT NOT NULL DEFAULT 'mint' CHECK(avatar IN ('mint','blue','amber','violet')),
 share_contributions INTEGER NOT NULL DEFAULT 0 CHECK(share_contributions IN(0,1)),
 revision INTEGER NOT NULL DEFAULT 0 CHECK(revision>=0),
 updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS v8_preference_operations (
 player_id TEXT NOT NULL REFERENCES players(id),
 operation_id TEXT NOT NULL,
 request_hash TEXT NOT NULL CHECK(length(request_hash)=64),
 applied_revision INTEGER NOT NULL CHECK(applied_revision>0),
 created_at INTEGER NOT NULL,
 PRIMARY KEY(player_id,operation_id)
);
CREATE TABLE IF NOT EXISTS v8_practice_operations (
 player_id TEXT NOT NULL REFERENCES players(id),
 operation_id TEXT NOT NULL,
 request_hash TEXT NOT NULL CHECK(length(request_hash)=64),
 practice_id TEXT NOT NULL REFERENCES practice(id),
 created_at INTEGER NOT NULL,
 PRIMARY KEY(player_id,operation_id)
);
CREATE INDEX IF NOT EXISTS v8_history_cursor ON attempts(player_id,created DESC,id DESC);
