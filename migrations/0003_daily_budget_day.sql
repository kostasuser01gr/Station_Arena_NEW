-- Preserve all daily activity history; support indexed UTC-day admission counts.
CREATE INDEX IF NOT EXISTS daily_budget_day_player ON daily_budget(day,player_id);
