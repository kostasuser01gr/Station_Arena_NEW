-- Additive, bounded storage. Do not delete or reinterpret historical daily_budget rows.
CREATE TABLE IF NOT EXISTS authenticated_activity_burst (
 player_id TEXT PRIMARY KEY NOT NULL REFERENCES players(id),
 window_start INTEGER NOT NULL CHECK(window_start>=0),
 mutations INTEGER NOT NULL CHECK(mutations BETWEEN 1 AND 120)
);
