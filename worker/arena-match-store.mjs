// Candidate D1 repository, deliberately not wired to public routes.
// Callers must obtain actorId and current time from server-authenticated context.
const q=(db,sql,...args)=>db.prepare(sql).bind(...args);
const one=(db,sql,...args)=>q(db,sql,...args).first();
const codePattern=/^[a-f0-9]{24}$/;
const uuidPattern=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const readinessMs=120000;
export async function adoptLegacyLobby(db,{code,actorId}){
 if(!codePattern.test(code)||!actorId)throw Error('Invalid lobby adoption');
 const member="EXISTS(SELECT 1 FROM members m WHERE m.room_id=r.id AND m.player_id=?)";
 await db.batch([
  q(db,`INSERT OR IGNORE INTO arena_lobbies(code,legacy_room_id,owner_id)
   SELECT r.id,r.id,r.host FROM rooms r WHERE r.id=? AND ${member}`,code,actorId),
  q(db,`INSERT OR IGNORE INTO arena_matches(id,lobby_code,ordinal,state,target_rounds)
   SELECT r.id,r.id,1,CASE WHEN r.status='finished' THEN 'finished' ELSE 'playing' END,5
   FROM rooms r JOIN arena_lobbies l ON l.legacy_room_id=r.id WHERE r.id=? AND ${member}`,code,actorId),
  q(db,`INSERT OR IGNORE INTO arena_lobby_members(lobby_code,player_id)
   SELECT r.id,m.player_id FROM rooms r JOIN arena_lobbies l ON l.legacy_room_id=r.id JOIN members m ON m.room_id=r.id
   WHERE r.id=? AND ${member}`,code,actorId),
 ]);
 return one(db,'SELECT l.code,l.state,l.revision FROM arena_lobbies l JOIN arena_lobby_members m ON m.lobby_code=l.code WHERE l.code=? AND m.player_id=?',code,actorId);
}
export async function markLobbyReady(db,{code,actorId,epoch,now}){
 if(!codePattern.test(code)||!actorId||!Number.isSafeInteger(epoch)||!Number.isSafeInteger(now))throw Error('Invalid ready operation');
 const result=await q(db,`UPDATE arena_lobby_members SET ready_epoch=?,ready_at=? WHERE lobby_code=? AND player_id=?
  AND EXISTS(SELECT 1 FROM arena_lobbies l JOIN players p ON p.id=arena_lobby_members.player_id
   WHERE l.code=arena_lobby_members.lobby_code AND l.state='open' AND l.ready_epoch=? AND p.active=1)`,
  epoch,now,code,actorId,epoch).run();
 return result.meta.changes===1;
}
export async function startRematch(db,{code,actorId,revision,operationId,matchId,now}){
 if(!codePattern.test(code)||!codePattern.test(matchId)||matchId===code||!uuidPattern.test(operationId)||!actorId||!Number.isSafeInteger(revision)||!Number.isSafeInteger(now))throw Error('Invalid match operation');
 // Caller derives matchId from a hashed, lobby-specific, stable operation before retry.
 const fingerprint=JSON.stringify([actorId,revision,matchId]), cutoff=now-readinessMs;
 const eligible=`SELECT l.code FROM arena_lobbies l WHERE l.code=? AND l.owner_id=? AND l.revision=? AND l.state='open'
  AND EXISTS(SELECT 1 FROM arena_matches am WHERE am.lobby_code=l.code AND am.state IN('finished','abandoned'))
  AND NOT EXISTS(SELECT 1 FROM arena_matches am WHERE am.lobby_code=l.code AND am.state='playing')
  AND (SELECT COUNT(*) FROM arena_lobby_members lm JOIN players p ON p.id=lm.player_id AND p.active=1
   WHERE lm.lobby_code=l.code AND lm.ready_epoch=l.ready_epoch AND lm.ready_at BETWEEN ? AND ?) BETWEEN 2 AND 25`;
 const unresolved="SELECT 1 FROM arena_match_operations WHERE lobby_code=? AND operation_id=? AND fingerprint=? AND match_id IS NULL";
 const op=[code,operationId,fingerprint];
 await db.batch([
  q(db,`INSERT OR IGNORE INTO arena_match_operations(lobby_code,operation_id,actor_id,fingerprint)
   SELECT e.code,?,?,? FROM (${eligible}) e`,operationId,actorId,fingerprint,code,actorId,revision,cutoff,now),
  q(db,`INSERT INTO rooms(id,host,created) SELECT ?,?,? WHERE EXISTS(${unresolved})`,matchId,actorId,now,...op),
  q(db,`INSERT INTO arena_matches(id,lobby_code,ordinal,state,target_rounds)
   SELECT ?,?,COALESCE((SELECT MAX(ordinal) FROM arena_matches WHERE lobby_code=?),0)+1,'playing',5
   WHERE EXISTS(${unresolved})`,matchId,code,code,...op),
  q(db,`INSERT OR IGNORE INTO members(room_id,player_id)
   SELECT ?,lm.player_id FROM arena_lobby_members lm JOIN arena_lobbies l ON l.code=lm.lobby_code JOIN players p ON p.id=lm.player_id AND p.active=1
   WHERE l.code=? AND lm.ready_epoch=l.ready_epoch AND lm.ready_at BETWEEN ? AND ? AND EXISTS(${unresolved})`,matchId,code,cutoff,now,...op),
  q(db,`UPDATE arena_match_operations SET match_id=? WHERE lobby_code=? AND operation_id=? AND fingerprint=? AND match_id IS NULL`,matchId,...op),
  q(db,`UPDATE arena_lobbies SET revision=revision+1,ready_epoch=ready_epoch+1 WHERE code=? AND changes()=1`,code)
 ]);
 const replay=await one(db,'SELECT fingerprint,match_id AS matchId FROM arena_match_operations WHERE lobby_code=? AND operation_id=?',code,operationId);
 if(!replay)return {ok:false,code:'NOT_READY_OR_STALE'};
 if(replay.fingerprint!==fingerprint)return {ok:false,code:'OPERATION_CONFLICT'};
 return {ok:true,roomCode:code,matchId:replay.matchId};
}
