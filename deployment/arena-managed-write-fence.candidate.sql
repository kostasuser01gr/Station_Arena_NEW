-- NON-APPLIED CANDIDATE. Apply only after the managed model schema with independent authorization.
-- The primary D1 commits the epoch transition before the provider traffic assignment changes.
-- RAISE(ABORT) rejects the statement; D1 batch rolls back the entire enclosing transaction.
-- Do not remove the fence or drop tables to recover. The guard defaults to frozen if its row is lost.
-- sa:statement
CREATE TABLE arena_write_fence (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  frozen INTEGER NOT NULL CHECK(frozen IN (0,1)),
  epoch INTEGER NOT NULL CHECK(epoch>=0)
);
-- sa:statement
INSERT INTO arena_write_fence(singleton,frozen,epoch) VALUES(1,0,0);
-- sa:statement
CREATE TRIGGER fence_rooms_insert
BEFORE INSERT ON rooms
WHEN COALESCE((SELECT frozen FROM arena_write_fence WHERE singleton=1),1)=1
BEGIN
  SELECT RAISE(ABORT,'SA_MULTIPLAYER_WRITE_FROZEN');
END;
-- sa:statement
CREATE TRIGGER fence_rooms_update
BEFORE UPDATE ON rooms
WHEN COALESCE((SELECT frozen FROM arena_write_fence WHERE singleton=1),1)=1
BEGIN
  SELECT RAISE(ABORT,'SA_MULTIPLAYER_WRITE_FROZEN');
END;
-- sa:statement
CREATE TRIGGER fence_rooms_delete
BEFORE DELETE ON rooms
WHEN COALESCE((SELECT frozen FROM arena_write_fence WHERE singleton=1),1)=1
BEGIN
  SELECT RAISE(ABORT,'SA_MULTIPLAYER_WRITE_FROZEN');
END;
-- sa:statement
CREATE TRIGGER fence_members_insert
BEFORE INSERT ON members
WHEN COALESCE((SELECT frozen FROM arena_write_fence WHERE singleton=1),1)=1
BEGIN
  SELECT RAISE(ABORT,'SA_MULTIPLAYER_WRITE_FROZEN');
END;
-- sa:statement
CREATE TRIGGER fence_members_update
BEFORE UPDATE ON members
WHEN COALESCE((SELECT frozen FROM arena_write_fence WHERE singleton=1),1)=1
BEGIN
  SELECT RAISE(ABORT,'SA_MULTIPLAYER_WRITE_FROZEN');
END;
-- sa:statement
CREATE TRIGGER fence_members_delete
BEFORE DELETE ON members
WHEN COALESCE((SELECT frozen FROM arena_write_fence WHERE singleton=1),1)=1
BEGIN
  SELECT RAISE(ABORT,'SA_MULTIPLAYER_WRITE_FROZEN');
END;
-- sa:statement
CREATE TRIGGER fence_room_rounds_insert
BEFORE INSERT ON room_rounds
WHEN COALESCE((SELECT frozen FROM arena_write_fence WHERE singleton=1),1)=1
BEGIN
  SELECT RAISE(ABORT,'SA_MULTIPLAYER_WRITE_FROZEN');
END;
-- sa:statement
CREATE TRIGGER fence_room_rounds_update
BEFORE UPDATE ON room_rounds
WHEN COALESCE((SELECT frozen FROM arena_write_fence WHERE singleton=1),1)=1
BEGIN
  SELECT RAISE(ABORT,'SA_MULTIPLAYER_WRITE_FROZEN');
END;
-- sa:statement
CREATE TRIGGER fence_room_rounds_delete
BEFORE DELETE ON room_rounds
WHEN COALESCE((SELECT frozen FROM arena_write_fence WHERE singleton=1),1)=1
BEGIN
  SELECT RAISE(ABORT,'SA_MULTIPLAYER_WRITE_FROZEN');
END;
-- sa:statement
CREATE TRIGGER fence_attempts_insert
BEFORE INSERT ON attempts
WHEN COALESCE((SELECT frozen FROM arena_write_fence WHERE singleton=1),1)=1 AND NEW.room_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT,'SA_MULTIPLAYER_WRITE_FROZEN');
END;
-- sa:statement
CREATE TRIGGER fence_attempts_update
BEFORE UPDATE ON attempts
WHEN COALESCE((SELECT frozen FROM arena_write_fence WHERE singleton=1),1)=1 AND (OLD.room_id IS NOT NULL OR NEW.room_id IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT,'SA_MULTIPLAYER_WRITE_FROZEN');
END;
-- sa:statement
CREATE TRIGGER fence_attempts_delete
BEFORE DELETE ON attempts
WHEN COALESCE((SELECT frozen FROM arena_write_fence WHERE singleton=1),1)=1 AND OLD.room_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT,'SA_MULTIPLAYER_WRITE_FROZEN');
END;
-- sa:statement
CREATE TRIGGER fence_room_events_insert
BEFORE INSERT ON room_events
WHEN COALESCE((SELECT frozen FROM arena_write_fence WHERE singleton=1),1)=1
BEGIN
  SELECT RAISE(ABORT,'SA_MULTIPLAYER_WRITE_FROZEN');
END;
-- sa:statement
CREATE TRIGGER fence_room_events_update
BEFORE UPDATE ON room_events
WHEN COALESCE((SELECT frozen FROM arena_write_fence WHERE singleton=1),1)=1
BEGIN
  SELECT RAISE(ABORT,'SA_MULTIPLAYER_WRITE_FROZEN');
END;
-- sa:statement
CREATE TRIGGER fence_room_events_delete
BEFORE DELETE ON room_events
WHEN COALESCE((SELECT frozen FROM arena_write_fence WHERE singleton=1),1)=1
BEGIN
  SELECT RAISE(ABORT,'SA_MULTIPLAYER_WRITE_FROZEN');
END;
-- sa:statement
CREATE TRIGGER fence_arena_lobbies_insert
BEFORE INSERT ON arena_lobbies
WHEN COALESCE((SELECT frozen FROM arena_write_fence WHERE singleton=1),1)=1
BEGIN
  SELECT RAISE(ABORT,'SA_MULTIPLAYER_WRITE_FROZEN');
END;
-- sa:statement
CREATE TRIGGER fence_arena_lobbies_update
BEFORE UPDATE ON arena_lobbies
WHEN COALESCE((SELECT frozen FROM arena_write_fence WHERE singleton=1),1)=1
BEGIN
  SELECT RAISE(ABORT,'SA_MULTIPLAYER_WRITE_FROZEN');
END;
-- sa:statement
CREATE TRIGGER fence_arena_lobbies_delete
BEFORE DELETE ON arena_lobbies
WHEN COALESCE((SELECT frozen FROM arena_write_fence WHERE singleton=1),1)=1
BEGIN
  SELECT RAISE(ABORT,'SA_MULTIPLAYER_WRITE_FROZEN');
END;
-- sa:statement
CREATE TRIGGER fence_arena_lobby_members_insert
BEFORE INSERT ON arena_lobby_members
WHEN COALESCE((SELECT frozen FROM arena_write_fence WHERE singleton=1),1)=1
BEGIN
  SELECT RAISE(ABORT,'SA_MULTIPLAYER_WRITE_FROZEN');
END;
-- sa:statement
CREATE TRIGGER fence_arena_lobby_members_update
BEFORE UPDATE ON arena_lobby_members
WHEN COALESCE((SELECT frozen FROM arena_write_fence WHERE singleton=1),1)=1
BEGIN
  SELECT RAISE(ABORT,'SA_MULTIPLAYER_WRITE_FROZEN');
END;
-- sa:statement
CREATE TRIGGER fence_arena_lobby_members_delete
BEFORE DELETE ON arena_lobby_members
WHEN COALESCE((SELECT frozen FROM arena_write_fence WHERE singleton=1),1)=1
BEGIN
  SELECT RAISE(ABORT,'SA_MULTIPLAYER_WRITE_FROZEN');
END;
-- sa:statement
CREATE TRIGGER fence_arena_lobby_presence_insert
BEFORE INSERT ON arena_lobby_presence
WHEN COALESCE((SELECT frozen FROM arena_write_fence WHERE singleton=1),1)=1
BEGIN
  SELECT RAISE(ABORT,'SA_MULTIPLAYER_WRITE_FROZEN');
END;
-- sa:statement
CREATE TRIGGER fence_arena_lobby_presence_update
BEFORE UPDATE ON arena_lobby_presence
WHEN COALESCE((SELECT frozen FROM arena_write_fence WHERE singleton=1),1)=1
BEGIN
  SELECT RAISE(ABORT,'SA_MULTIPLAYER_WRITE_FROZEN');
END;
-- sa:statement
CREATE TRIGGER fence_arena_matches_insert
BEFORE INSERT ON arena_matches
WHEN COALESCE((SELECT frozen FROM arena_write_fence WHERE singleton=1),1)=1
BEGIN
  SELECT RAISE(ABORT,'SA_MULTIPLAYER_WRITE_FROZEN');
END;
-- sa:statement
CREATE TRIGGER fence_arena_matches_update
BEFORE UPDATE ON arena_matches
WHEN COALESCE((SELECT frozen FROM arena_write_fence WHERE singleton=1),1)=1
BEGIN
  SELECT RAISE(ABORT,'SA_MULTIPLAYER_WRITE_FROZEN');
END;
-- sa:statement
CREATE TRIGGER fence_arena_matches_delete
BEFORE DELETE ON arena_matches
WHEN COALESCE((SELECT frozen FROM arena_write_fence WHERE singleton=1),1)=1
BEGIN
  SELECT RAISE(ABORT,'SA_MULTIPLAYER_WRITE_FROZEN');
END;
-- sa:statement
CREATE TRIGGER fence_arena_match_round_lifecycle_insert
BEFORE INSERT ON arena_match_round_lifecycle
WHEN COALESCE((SELECT frozen FROM arena_write_fence WHERE singleton=1),1)=1
BEGIN
  SELECT RAISE(ABORT,'SA_MULTIPLAYER_WRITE_FROZEN');
END;
-- sa:statement
CREATE TRIGGER fence_arena_match_round_lifecycle_update
BEFORE UPDATE ON arena_match_round_lifecycle
WHEN COALESCE((SELECT frozen FROM arena_write_fence WHERE singleton=1),1)=1
BEGIN
  SELECT RAISE(ABORT,'SA_MULTIPLAYER_WRITE_FROZEN');
END;
-- sa:statement
CREATE TRIGGER fence_arena_match_round_lifecycle_delete
BEFORE DELETE ON arena_match_round_lifecycle
WHEN COALESCE((SELECT frozen FROM arena_write_fence WHERE singleton=1),1)=1
BEGIN
  SELECT RAISE(ABORT,'SA_MULTIPLAYER_WRITE_FROZEN');
END;
-- sa:statement
CREATE TRIGGER fence_arena_match_operations_insert
BEFORE INSERT ON arena_match_operations
WHEN COALESCE((SELECT frozen FROM arena_write_fence WHERE singleton=1),1)=1
BEGIN
  SELECT RAISE(ABORT,'SA_MULTIPLAYER_WRITE_FROZEN');
END;
-- sa:statement
CREATE TRIGGER fence_arena_match_operations_update
BEFORE UPDATE ON arena_match_operations
WHEN COALESCE((SELECT frozen FROM arena_write_fence WHERE singleton=1),1)=1
BEGIN
  SELECT RAISE(ABORT,'SA_MULTIPLAYER_WRITE_FROZEN');
END;
-- sa:statement
CREATE TRIGGER fence_arena_match_operations_delete
BEFORE DELETE ON arena_match_operations
WHEN COALESCE((SELECT frozen FROM arena_write_fence WHERE singleton=1),1)=1
BEGIN
  SELECT RAISE(ABORT,'SA_MULTIPLAYER_WRITE_FROZEN');
END;
-- sa:statement
CREATE TRIGGER fence_arena_match_round_operations_insert
BEFORE INSERT ON arena_match_round_operations
WHEN COALESCE((SELECT frozen FROM arena_write_fence WHERE singleton=1),1)=1
BEGIN
  SELECT RAISE(ABORT,'SA_MULTIPLAYER_WRITE_FROZEN');
END;
-- sa:statement
CREATE TRIGGER fence_arena_match_round_operations_update
BEFORE UPDATE ON arena_match_round_operations
WHEN COALESCE((SELECT frozen FROM arena_write_fence WHERE singleton=1),1)=1
BEGIN
  SELECT RAISE(ABORT,'SA_MULTIPLAYER_WRITE_FROZEN');
END;
-- sa:statement
CREATE TRIGGER fence_arena_match_round_operations_delete
BEFORE DELETE ON arena_match_round_operations
WHEN COALESCE((SELECT frozen FROM arena_write_fence WHERE singleton=1),1)=1
BEGIN
  SELECT RAISE(ABORT,'SA_MULTIPLAYER_WRITE_FROZEN');
END;
