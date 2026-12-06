-- D1 is the authoritative event journal. No answers, scores or credentials are stored here.
CREATE TABLE IF NOT EXISTS room_events (
 room_id TEXT NOT NULL REFERENCES rooms(id),
 revision INTEGER NOT NULL CHECK(revision>0),
 operation TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN('membership','round','answered')),
 player_id TEXT REFERENCES players(id),
 round INTEGER NOT NULL CHECK(round BETWEEN 0 AND 5),
 status TEXT NOT NULL CHECK(status IN('lobby','active','finished')),
 PRIMARY KEY(room_id,revision),
 UNIQUE(room_id,operation),
 CHECK((kind='round' AND player_id IS NULL) OR (kind IN('membership','answered') AND player_id IS NOT NULL))
);
