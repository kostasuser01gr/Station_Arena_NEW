-- Additional bounded query paths; no data mutation or new service.
CREATE INDEX IF NOT EXISTS rooms_host_created ON rooms(host,created);
CREATE INDEX IF NOT EXISTS members_player_room ON members(player_id,room_id);
CREATE INDEX IF NOT EXISTS attempts_player_question ON attempts(player_id,question_id,correct);
CREATE INDEX IF NOT EXISTS questions_enabled_category ON questions(enabled,category,difficulty);
CREATE INDEX IF NOT EXISTS exams_player_status_expires ON exams(player_id,status,expires);
