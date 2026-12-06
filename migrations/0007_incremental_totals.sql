-- Additive derived cache. Existing histories remain uncached until a bounded verified backfill.
-- sa:statement
CREATE TABLE IF NOT EXISTS player_lifetime_totals(
 player_id TEXT PRIMARY KEY NOT NULL REFERENCES players(id) ON DELETE CASCADE,
 attempts INTEGER NOT NULL CHECK(attempts>=0),
 correct INTEGER NOT NULL CHECK(correct>=0 AND correct<=attempts),
 xp INTEGER NOT NULL CHECK(xp>=0)
);
-- sa:statement
CREATE TRIGGER IF NOT EXISTS sa_totals_new_player AFTER INSERT ON players BEGIN
 INSERT OR IGNORE INTO player_lifetime_totals VALUES(NEW.id,0,0,0);
END;
-- sa:statement
CREATE TRIGGER IF NOT EXISTS sa_totals_attempt_insert AFTER INSERT ON attempts
WHEN NEW.room_id IS NULL OR EXISTS(SELECT 1 FROM rooms WHERE id=NEW.room_id AND status='finished')
BEGIN
 UPDATE player_lifetime_totals SET attempts=attempts+1,correct=correct+NEW.correct,xp=xp+NEW.points WHERE player_id=NEW.player_id;
END;
-- sa:statement
CREATE TRIGGER IF NOT EXISTS sa_totals_attempt_change AFTER UPDATE ON attempts BEGIN
 DELETE FROM player_lifetime_totals WHERE player_id IN(OLD.player_id,NEW.player_id);
END;
-- sa:statement
CREATE TRIGGER IF NOT EXISTS sa_totals_attempt_delete AFTER DELETE ON attempts BEGIN
 DELETE FROM player_lifetime_totals WHERE player_id=OLD.player_id;
END;
-- sa:statement
CREATE TRIGGER IF NOT EXISTS sa_totals_room_finish AFTER UPDATE OF status ON rooms
WHEN OLD.status<>'finished' AND NEW.status='finished'
BEGIN
 INSERT INTO player_lifetime_totals(player_id,attempts,correct,xp)
 SELECT a.player_id,COUNT(*),SUM(a.correct),SUM(a.points)
 FROM attempts a JOIN player_lifetime_totals s ON s.player_id=a.player_id
 WHERE a.room_id=NEW.id GROUP BY a.player_id
 ON CONFLICT(player_id) DO UPDATE SET attempts=attempts+excluded.attempts,correct=correct+excluded.correct,xp=xp+excluded.xp;
END;
-- sa:statement
CREATE TRIGGER IF NOT EXISTS sa_totals_room_reopen AFTER UPDATE OF status ON rooms
WHEN OLD.status='finished' AND NEW.status<>'finished'
BEGIN
 DELETE FROM player_lifetime_totals WHERE player_id IN(SELECT player_id FROM attempts WHERE room_id=NEW.id);
END;
