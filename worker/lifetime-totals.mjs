// Cached rows are transactionally maintained by the additive migration.
export const LEGACY_TOTALS_SQL="SELECT COUNT(*) attempts,COALESCE(SUM(a.correct),0) correct,COALESCE(SUM(a.points),0) xp FROM attempts a WHERE a.player_id=? AND (a.room_id IS NULL OR EXISTS (SELECT 1 FROM rooms r WHERE r.id=a.room_id AND r.status='finished'))";
export const LIFETIME_TOTALS_SQL="SELECT attempts,correct,xp FROM player_lifetime_totals WHERE player_id=? UNION ALL "+LEGACY_TOTALS_SQL+" LIMIT 1";
export const BACKFILL_TOTALS_SQL="INSERT OR IGNORE INTO player_lifetime_totals(player_id,attempts,correct,xp) SELECT p.id,t.attempts,t.correct,t.xp FROM players p CROSS JOIN ("+LEGACY_TOTALS_SQL+") t WHERE p.id=?";
