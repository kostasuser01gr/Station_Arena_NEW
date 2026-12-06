-- V7 candidate: additive operator-only provenance; no inference from display names.
-- Absence means unknown, not real. Never populate using a name prefix.
CREATE TABLE IF NOT EXISTS participant_provenance (
  player_id TEXT PRIMARY KEY NOT NULL REFERENCES players(id),
  classification TEXT NOT NULL CHECK(classification IN ('real','test')),
  evidence_ref TEXT NOT NULL CHECK(length(trim(evidence_ref)) BETWEEN 1 AND 160),
  recorded_at INTEGER NOT NULL CHECK(recorded_at > 0)
);
-- Aggregate operator-only view: no participant identity or private content.
CREATE VIEW IF NOT EXISTS participant_provenance_counts AS
SELECT COALESCE(pv.classification,'unknown') AS classification, COUNT(*) AS participants
FROM players p LEFT JOIN participant_provenance pv ON pv.player_id=p.id
GROUP BY COALESCE(pv.classification,'unknown');
-- Completed history only, with each participant classified independently.
-- No room-level exclusion: mixed rooms preserve real members' completed scores.
CREATE VIEW IF NOT EXISTS completed_attempt_provenance_totals AS
SELECT COALESCE(pv.classification,'unknown') AS classification,
       COUNT(*) AS attempts, COALESCE(SUM(a.correct),0) AS correct,
       COALESCE(SUM(a.points),0) AS points
FROM attempts a LEFT JOIN participant_provenance pv ON pv.player_id=a.player_id
WHERE a.room_id IS NULL OR EXISTS (SELECT 1 FROM rooms r WHERE r.id=a.room_id AND r.status='finished')
GROUP BY COALESCE(pv.classification,'unknown');
