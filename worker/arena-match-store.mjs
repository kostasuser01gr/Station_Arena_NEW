import {ROOM_IDLE_MS,liveRoomSql} from './room-lifecycle.mjs';

// Candidate D1 repository, deliberately not wired to public routes.
// Callers must obtain actorId and current time from server-authenticated context.
const q=(db,sql,...args)=>db.prepare(sql).bind(...args);
const one=(db,sql,...args)=>q(db,sql,...args).first();
const codePattern=/^[a-f0-9]{24}$/;
const uuidPattern=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const readinessMs=120000;
const presenceMs=45000;
const hostGraceMs=90000;
export async function adoptLegacyLobby(db,{code,actorId,sessionId,now}){
 if(!validSessionInput(code,actorId,sessionId,now))return null;
 const cutoff=now-ROOM_IDLE_MS, recoverable=liveRoomSql('r.');
 const member=`EXISTS(SELECT 1 FROM members m WHERE m.room_id=r.id AND m.player_id=? AND ${sessionFor('m.player_id')})`;
 await db.batch([
  q(db,`INSERT OR IGNORE INTO arena_lobbies(code,legacy_room_id,owner_id,owner_seen_at)
   SELECT r.id,r.id,r.host,? FROM rooms r WHERE r.id=? AND ${member}`,now,code,actorId,sessionId,now),
  q(db,`INSERT OR IGNORE INTO arena_matches(id,lobby_code,ordinal,state,target_rounds)
   SELECT r.id,r.id,1,CASE WHEN r.status='finished' THEN 'finished' WHEN (r.status='lobby' AND r.round=0) OR NOT (${recoverable}) THEN 'abandoned' ELSE 'playing' END,5
   FROM rooms r JOIN arena_lobbies l ON l.legacy_room_id=r.id WHERE r.id=? AND ${member}`,cutoff,code,actorId,sessionId,now),
  q(db,`UPDATE arena_matches SET state=(SELECT CASE WHEN r.status='finished' THEN 'finished' ELSE 'abandoned' END FROM rooms r WHERE r.id=arena_matches.id) WHERE id=? AND ordinal=1 AND state='playing'
   AND EXISTS(SELECT 1 FROM rooms r WHERE r.id=arena_matches.id AND (r.status='finished' OR (r.status='lobby' AND r.round=0) OR NOT (${recoverable})) AND ${member})`,code,cutoff,actorId,sessionId,now),
  q(db,`INSERT OR IGNORE INTO arena_lobby_members(lobby_code,player_id)
   SELECT r.id,m.player_id FROM rooms r JOIN arena_lobbies l ON l.legacy_room_id=r.id JOIN members m ON m.room_id=r.id
   WHERE r.id=? AND ${member}`,code,actorId,sessionId,now),
 ]);
 return one(db,`SELECT l.code,l.state,l.revision FROM arena_lobbies l JOIN arena_lobby_members m ON m.lobby_code=l.code WHERE l.code=? AND m.player_id=? AND ${sessionFor('m.player_id')}`,code,actorId,sessionId,now);
}
export async function markLobbyReady(db,{code,actorId,sessionId,epoch,now}){
 if(!validSessionInput(code,actorId,sessionId,now)||!Number.isSafeInteger(epoch))return false;
 const result=await q(db,`UPDATE arena_lobby_members SET ready_epoch=?,ready_at=? WHERE lobby_code=? AND player_id=?
  AND EXISTS(SELECT 1 FROM arena_lobbies l JOIN players p ON p.id=arena_lobby_members.player_id
   WHERE l.code=arena_lobby_members.lobby_code AND l.state='open' AND l.ready_epoch=? AND p.active=1)
  AND ${sessionFor('arena_lobby_members.player_id')}
  AND ${presenceFor('arena_lobby_members.lobby_code','arena_lobby_members.player_id')}`,
  epoch,now,code,actorId,epoch,sessionId,now,now-presenceMs,now,now).run();
 return result.meta.changes===1;
}
export async function startRematch(db,{code,actorId,sessionId,revision,operationId,matchId,now}){
 if(!validSessionInput(code,actorId,sessionId,now)||!codePattern.test(matchId)||matchId===code||!uuidPattern.test(operationId)||!Number.isSafeInteger(revision))throw Error('Invalid match operation');
 // Caller derives matchId from a hashed, lobby-specific, stable operation before retry.
 if(!await one(db,`SELECT 1 WHERE ${sessionFor('?')}`,sessionId,actorId,now))return {ok:false,code:'NOT_READY_OR_STALE'};
 const fingerprint=JSON.stringify([actorId,revision,matchId]), cutoff=now-readinessMs;
 const hostSession=`AND ${sessionFor('l.owner_id')}`;
 const freshMember=`AND ${presenceFor('l.code','lm.player_id')}`;
 const eligible=`SELECT l.code FROM arena_lobbies l WHERE l.code=? AND l.owner_id=? AND l.revision=? AND l.state='open' ${hostSession}
  AND EXISTS(SELECT 1 FROM arena_matches am WHERE am.lobby_code=l.code AND am.state IN('finished','abandoned'))
  AND NOT EXISTS(SELECT 1 FROM arena_matches am WHERE am.lobby_code=l.code AND am.state='playing')
  AND EXISTS(SELECT 1 FROM arena_lobby_members hm WHERE hm.lobby_code=l.code AND hm.player_id=l.owner_id
   AND hm.ready_epoch=l.ready_epoch AND hm.ready_at BETWEEN ? AND ?
   AND ${presenceFor('l.code','hm.player_id')})
  AND (SELECT COUNT(*) FROM arena_lobby_members lm JOIN players p ON p.id=lm.player_id AND p.active=1
   WHERE lm.lobby_code=l.code AND lm.ready_epoch=l.ready_epoch AND lm.ready_at BETWEEN ? AND ? ${freshMember}) BETWEEN 2 AND 25`;
 const unresolved="SELECT 1 FROM arena_match_operations WHERE lobby_code=? AND operation_id=? AND fingerprint=? AND match_id IS NULL";
 const op=[code,operationId,fingerprint];
 await db.batch([
  // Project genuinely completed/expired legacy matches without altering room or results.
  q(db,`UPDATE arena_matches SET state=(SELECT CASE WHEN r.status='finished' THEN 'finished' ELSE 'abandoned' END FROM rooms r WHERE r.id=arena_matches.id)
   WHERE lobby_code=? AND ordinal=1 AND state='playing'
   AND EXISTS(SELECT 1 FROM rooms r WHERE r.id=arena_matches.id AND (r.status='finished' OR NOT (${liveRoomSql('r.')})))
   AND EXISTS(SELECT 1 FROM arena_lobbies l WHERE l.code=arena_matches.lobby_code AND l.owner_id=? AND ${sessionFor('l.owner_id')})`,
   code,now-ROOM_IDLE_MS,actorId,sessionId,now),
  q(db,`INSERT OR IGNORE INTO arena_match_operations(lobby_code,operation_id,actor_id,fingerprint)
   SELECT e.code,?,?,? FROM (${eligible}) e`,operationId,actorId,fingerprint,code,actorId,revision,sessionId,now,cutoff,now,now-presenceMs,now,now,cutoff,now,now-presenceMs,now,now),
  q(db,`INSERT INTO rooms(id,host,created) SELECT ?,?,? WHERE EXISTS(${unresolved})`,matchId,actorId,now,...op),
  q(db,`INSERT INTO arena_matches(id,lobby_code,ordinal,state,target_rounds)
   SELECT ?,?,COALESCE((SELECT MAX(ordinal) FROM arena_matches WHERE lobby_code=?),0)+1,'playing',5
   WHERE EXISTS(${unresolved})`,matchId,code,code,...op),
  q(db,`INSERT OR IGNORE INTO members(room_id,player_id)
   SELECT ?,lm.player_id FROM arena_lobby_members lm JOIN arena_lobbies l ON l.code=lm.lobby_code JOIN players p ON p.id=lm.player_id AND p.active=1
   WHERE l.code=? AND lm.ready_epoch=l.ready_epoch AND lm.ready_at BETWEEN ? AND ? ${freshMember} AND EXISTS(${unresolved})`,matchId,code,cutoff,now,now-presenceMs,now,now,...op),
  q(db,`UPDATE arena_match_operations SET match_id=? WHERE lobby_code=? AND operation_id=? AND fingerprint=? AND match_id IS NULL`,matchId,...op),
  q(db,`UPDATE arena_lobbies SET revision=revision+1,ready_epoch=ready_epoch+1 WHERE code=? AND changes()=1`,code)
 ]);
 const replay=await one(db,`SELECT o.fingerprint,o.match_id AS matchId FROM arena_match_operations o
  WHERE o.lobby_code=? AND o.operation_id=? AND o.actor_id=? AND ${sessionFor('o.actor_id')}`,code,operationId,actorId,sessionId,now);
 if(!replay)return {ok:false,code:'NOT_READY_OR_STALE'};
 if(replay.fingerprint!==fingerprint)return {ok:false,code:'OPERATION_CONFLICT'};
 return {ok:true,roomCode:code,matchId:replay.matchId};
}

const durationMs=45000;
const sessionFor=(player)=>`EXISTS(SELECT 1 FROM sessions s JOIN players p ON p.id=s.player_id AND p.active=1
 WHERE s.id=? AND s.player_id=${player} AND s.expires>?)`;
const presenceFor=(lobby,player)=>`EXISTS(SELECT 1 FROM arena_lobby_presence pr JOIN sessions s
 ON s.id=pr.session_id AND s.player_id=pr.player_id JOIN players p ON p.id=pr.player_id AND p.active=1
 WHERE pr.lobby_code=${lobby} AND pr.player_id=${player} AND pr.seen_at>? AND pr.seen_at<=? AND s.expires>?)`;

// A MUTATING, authenticated foreground request. Do not call from passive socket state or serve from cache.
export async function recordLobbyPresence(db,{code,actorId,sessionId,now,details=false}){
 if(!validSessionInput(code,actorId,sessionId,now))return details?{member:false,changed:false}:false;
 const actorMember=`EXISTS(SELECT 1 FROM arena_lobby_members m WHERE m.lobby_code=? AND m.player_id=? AND ${sessionFor('m.player_id')})`;
 const eligible=`SELECT m.player_id FROM arena_lobby_members m WHERE m.lobby_code=?
  AND ${presenceFor('m.lobby_code','m.player_id')}
  AND (NOT EXISTS(SELECT 1 FROM arena_matches am WHERE am.lobby_code=m.lobby_code AND am.ordinal>1 AND am.state='playing')
   OR EXISTS(SELECT 1 FROM arena_matches am JOIN members mm ON mm.room_id=am.id AND mm.player_id=m.player_id
    WHERE am.lobby_code=m.lobby_code AND am.ordinal>1 AND am.state='playing'))
  ORDER BY m.player_id LIMIT 1`;
 const eligibleArgs=[code,now-presenceMs,now,now];
 const updates=await db.batch([
  ...(details?[q(db,`SELECT EXISTS(SELECT 1 FROM arena_lobby_members lm WHERE lm.lobby_code=? AND lm.player_id=?
   AND lm.ready_at BETWEEN ? AND ? AND lm.ready_epoch=(SELECT ready_epoch FROM arena_lobbies WHERE code=lm.lobby_code)
   AND NOT ${presenceFor('lm.lobby_code','lm.player_id')}) AS reactivating`,code,actorId,now-readinessMs,now,now-presenceMs,now,now)]:[]),
  q(db,`INSERT INTO arena_lobby_presence(lobby_code,player_id,session_id,seen_at)
   SELECT l.code,?,?,? FROM arena_lobbies l WHERE l.code=? AND l.state='open' AND ${actorMember}
   ON CONFLICT(lobby_code,session_id) DO UPDATE SET seen_at=excluded.seen_at WHERE seen_at<excluded.seen_at`,
   actorId,sessionId,now,code,code,actorId,sessionId,now),
  q(db,`UPDATE arena_lobbies SET owner_seen_at=? WHERE code=? AND state='open' AND owner_id=? AND owner_seen_at<?
   AND ${actorMember}`,now,code,actorId,now,code,actorId,sessionId,now),
  q(db,`UPDATE arena_lobbies SET owner_id=(${eligible}),owner_seen_at=?,revision=revision+1
   WHERE code=? AND state='open' AND owner_seen_at<=? AND (${eligible}) IS NOT NULL AND ${actorMember}`,
   ...eligibleArgs,now,code,now-hostGraceMs,...eligibleArgs,code,actorId,sessionId,now),
  q(db,`UPDATE rooms SET host=(SELECT owner_id FROM arena_lobbies WHERE code=?)
   WHERE changes()=1 AND id IN(SELECT id FROM arena_matches WHERE lobby_code=? AND ordinal>1 AND state='playing')`,code,code),
  q(db,`INSERT INTO room_events(room_id,revision,operation,kind,player_id,round,status)
   SELECT r.id,COALESCE((SELECT MAX(e.revision) FROM room_events e WHERE e.room_id=r.id),0)+1,
   'arena-host:'||l.revision,'round',NULL,r.round,r.status
   FROM arena_lobbies l JOIN arena_matches am ON am.lobby_code=l.code JOIN rooms r ON r.id=am.id
   WHERE l.code=? AND am.ordinal>1 AND am.state='playing' AND changes()=1`,code)
 ]);
 const member=!!await one(db,`SELECT 1 FROM arena_lobby_members m JOIN arena_lobbies l ON l.code=m.lobby_code AND l.state='open'
  WHERE m.lobby_code=? AND m.player_id=? AND ${sessionFor('m.player_id')}`,code,actorId,sessionId,now);
 return details?{member,changed:!!(updates[3]?.meta?.changes||updates[0]?.results?.[0]?.reactivating)}:member;
}
function validSessionInput(code,actorId,sessionId,now){
 return codePattern.test(code)&&typeof actorId==='string'&&actorId.length>0&&typeof sessionId==='string'&&sessionId.length>0&&Number.isSafeInteger(now)&&now>0;
}
export async function lobbySnapshot(db,{code,actorId,sessionId,now}){
 if(!validSessionInput(code,actorId,sessionId,now))return null;
 return one(db,`SELECT l.code,l.state,l.revision,l.ready_epoch AS readyEpoch,(l.owner_id=m.player_id) AS owner,
  COALESCE(m.ready_epoch=l.ready_epoch AND m.ready_at BETWEEN ? AND ? AND ${presenceFor('l.code','m.player_id')},0) AS ready,
  (SELECT COUNT(*) FROM arena_lobby_members lm WHERE lm.lobby_code=l.code) AS memberCount,
  EXISTS(SELECT 1 FROM arena_matches am0 JOIN rooms r0 ON r0.id=am0.id WHERE am0.lobby_code=l.code AND am0.ordinal=1 AND am0.state='playing' AND r0.status<>'finished' AND ${liveRoomSql('r0.')}) AS legacyBusy,
  (SELECT COUNT(*) FROM arena_lobby_members lm JOIN players p ON p.id=lm.player_id AND p.active=1
   WHERE lm.lobby_code=l.code AND lm.ready_epoch=l.ready_epoch AND lm.ready_at BETWEEN ? AND ?
   AND ${presenceFor('l.code','lm.player_id')}) AS readyCount,
  am.id AS matchId,COALESCE(am.state,completed.state) AS matchState,completed.id AS lastFinishedMatchId,COALESCE(r.round,0) AS round,COALESCE(rr.generation,0) AS generation,
  rr.phase,rr.deadline,am.target_rounds AS targetRounds,(am.id IS NOT NULL) AS canPlay
  FROM arena_lobbies l JOIN arena_lobby_members m ON m.lobby_code=l.code AND m.player_id=?
  LEFT JOIN arena_matches am ON am.lobby_code=l.code AND am.ordinal>1 AND am.state='playing'
   AND EXISTS(SELECT 1 FROM members mm WHERE mm.room_id=am.id AND mm.player_id=m.player_id)
  LEFT JOIN arena_matches completed ON completed.id=(
   SELECT done.id FROM arena_matches done JOIN members mm ON mm.room_id=done.id AND mm.player_id=m.player_id
   WHERE done.lobby_code=l.code AND done.ordinal>1 AND done.state='finished' ORDER BY done.ordinal DESC LIMIT 1
  )
  LEFT JOIN rooms r ON r.id=am.id
  LEFT JOIN arena_match_round_lifecycle rr ON rr.match_id=am.id AND rr.round=r.round
  WHERE l.code=? AND l.state='open' AND ${sessionFor('m.player_id')}`,now-readinessMs,now,now-presenceMs,now,now,now-ROOM_IDLE_MS,now-readinessMs,now,now-presenceMs,now,now,actorId,code,sessionId,now);
}
export async function joinLobby(db,{code,actorId,sessionId,now,details=false}){
 if(!validSessionInput(code,actorId,sessionId,now))return null;
 const [insert]=await db.batch([
  q(db,`INSERT OR IGNORE INTO arena_lobby_members(lobby_code,player_id)
   SELECT l.code,? FROM arena_lobbies l WHERE l.code=? AND l.state='open'
   AND (SELECT COUNT(*) FROM arena_lobby_members m WHERE m.lobby_code=l.code)<25
   AND ${sessionFor('?')}`,actorId,code,sessionId,actorId,now),
  q(db,"UPDATE arena_lobbies SET revision=revision+1 WHERE code=? AND changes()=1",code)
 ]);
 const view=await lobbySnapshot(db,{code,actorId,sessionId,now});
 return details?{view,changed:insert?.meta?.changes===1}:view;
}
export async function transitionMatchRound(db,{code,actorId,sessionId,operationId,matchId,round,generation,action,now,questionId}){
 const needsQuestion=action==='open'||action==='next';
 if(!validSessionInput(code,actorId,sessionId,now)||!codePattern.test(matchId)||!uuidPattern.test(operationId)||
  !['open','deadline','resume','next','finish'].includes(action)||!Number.isSafeInteger(round)||round<0||round>5||
  !Number.isSafeInteger(generation)||generation<0||(needsQuestion&&(typeof questionId!=='string'||!questionId)))
  return {ok:false,code:'INVALID_TRANSITION'};
 const initial=action==='open';
 if(initial?(round!==0||generation!==0):(round<1||generation<1))return {ok:false,code:'INVALID_TRANSITION'};
 // Bind retries to the same actor and currently valid session without logging session credentials.
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(sessionId));
 const sessionFingerprint=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
 const fp=JSON.stringify([code,actorId,sessionFingerprint,matchId,round,generation,action]);
 const hasAnswers="EXISTS(SELECT 1 FROM attempts a WHERE a.room_id=am.id AND a.round=r.round)";
 const validCurrent="EXISTS(SELECT 1 FROM questions current_q WHERE current_q.id=r.question_id AND current_q.enabled=1)";
 const unusedReplacement="EXISTS(SELECT 1 FROM questions replacement WHERE replacement.id=? AND replacement.enabled=1) AND NOT EXISTS(SELECT 1 FROM room_rounds used WHERE used.room_id=am.id AND used.question_id=?)";
 const replacement=typeof questionId==='string'&&questionId?questionId:null;
 const ready=`(SELECT COUNT(*) FROM arena_lobby_members lm JOIN members mm ON mm.room_id=am.id AND mm.player_id=lm.player_id
  JOIN players p ON p.id=lm.player_id AND p.active=1
  WHERE lm.lobby_code=l.code AND lm.ready_epoch=l.ready_epoch AND lm.ready_at BETWEEN ? AND ?
  AND ${presenceFor('l.code','lm.player_id')})>=2`;
 let guard, guardArgs=[];
 switch(action){
  case 'open': guard="r.status='lobby' AND rr.match_id IS NULL";break;
  case 'deadline': guard="rr.phase='open' AND rr.deadline<=?";guardArgs=[now];break;
  case 'resume': guard=`rr.phase='paused' AND NOT ${hasAnswers} AND ${ready} AND (${validCurrent} OR (${unusedReplacement}))`;guardArgs=[now-readinessMs,now,now-presenceMs,now,now,replacement,replacement];break;
  case 'next': guard=`rr.phase='review' AND ${hasAnswers} AND r.round<am.target_rounds`;break;
  case 'finish': guard=`rr.phase='review' AND ${hasAnswers} AND r.round=am.target_rounds`;break;
 }
 const nextRound=initial||action==='next'?round+1:round;
 const nextGeneration=initial||action==='next'?1:action==='resume'?generation+1:generation;
 const nextPhase=action==='deadline'?`CASE WHEN ${hasAnswers} THEN 'review' ELSE 'paused' END`:(action==='finish'?"'sealed'":"'open'");
 const nextDeadline=action==='deadline'||action==='finish'?null:now+durationMs;
 const op=[matchId,operationId,actorId,fp];
 const pending=`SELECT 1 FROM arena_match_round_operations WHERE match_id=? AND operation_id=? AND actor_id=? AND fingerprint=? AND applied=0`;
 await db.batch([
  q(db,`INSERT OR IGNORE INTO arena_match_round_operations(match_id,operation_id,actor_id,fingerprint,next_round,next_generation,next_phase,next_deadline)
   SELECT am.id,?,?,?, ?,?,${nextPhase},? FROM arena_lobbies l JOIN arena_matches am ON am.lobby_code=l.code
   JOIN rooms r ON r.id=am.id JOIN members m ON m.room_id=am.id AND m.player_id=?
   LEFT JOIN arena_match_round_lifecycle rr ON rr.match_id=am.id AND rr.round=r.round
   WHERE l.code=? AND l.state='open' AND am.id=? AND am.ordinal>1 AND am.state='playing'
   AND r.round=? AND COALESCE(rr.generation,0)=? AND ${sessionFor('m.player_id')}
   ${action==='deadline'?'':'AND l.owner_id=m.player_id'} AND ${guard}
   ${needsQuestion?`AND EXISTS(SELECT 1 FROM questions qu WHERE qu.id=? AND qu.enabled=1)
    AND NOT EXISTS(SELECT 1 FROM room_rounds qr WHERE qr.room_id=am.id AND qr.question_id=?)`:''}`,
   operationId,actorId,fp,nextRound,nextGeneration,nextDeadline,actorId,code,matchId,round,generation,sessionId,now,...guardArgs,...(needsQuestion?[questionId,questionId]:[])),
  ...(needsQuestion?[
   q(db,`INSERT INTO room_rounds(room_id,round,question_id) SELECT ?,?,? WHERE EXISTS(${pending})`,matchId,nextRound,questionId,...op),
   q(db,`INSERT INTO arena_match_round_lifecycle(match_id,round,generation,phase,deadline)
    SELECT match_id,next_round,next_generation,next_phase,next_deadline FROM arena_match_round_operations
    WHERE match_id=? AND operation_id=? AND actor_id=? AND fingerprint=? AND applied=0`,...op)
  ]:[]),
  ...(!initial&&action==='next'?[q(db,`UPDATE arena_match_round_lifecycle SET phase='sealed',deadline=NULL
   WHERE match_id=? AND round=? AND EXISTS(${pending})`,matchId,round,...op)]:[]),
  ...(!needsQuestion?[q(db,`UPDATE arena_match_round_lifecycle SET (phase,generation,deadline)=
   (SELECT next_phase,next_generation,next_deadline FROM arena_match_round_operations WHERE match_id=? AND operation_id=?)
   WHERE match_id=? AND round=? AND EXISTS(${pending})`,matchId,operationId,matchId,round,...op)]:[]),
  ...(action==='resume'&&replacement?[q(db,`UPDATE room_rounds SET question_id=?
   WHERE room_id=? AND round=? AND NOT EXISTS(SELECT 1 FROM questions current_q WHERE current_q.id=room_rounds.question_id AND current_q.enabled=1)
   AND EXISTS(${pending})`,replacement,matchId,round,...op)]:[]),
  q(db,`UPDATE rooms SET status=?,round=?,deadline=?,question_id=(SELECT question_id FROM room_rounds WHERE room_id=? AND round=?)
   WHERE id=? AND EXISTS(${pending})`,action==='finish'?'finished':'active',nextRound,nextDeadline??0,matchId,nextRound,matchId,...op),
  q(db,`INSERT INTO room_events(room_id,revision,operation,kind,player_id,round,status)
   SELECT r.id,COALESCE((SELECT MAX(e.revision) FROM room_events e WHERE e.room_id=r.id),0)+1,
   ?,'round',NULL,r.round,r.status FROM rooms r WHERE r.id=? AND EXISTS(${pending})`,
   'arena-round:'+operationId,matchId,...op),
  ...(action==='finish'?[q(db,`UPDATE arena_matches SET state='finished' WHERE id=? AND EXISTS(${pending})`,matchId,...op)]:[]),
  q(db,`UPDATE arena_lobbies SET revision=revision+1,ready_epoch=ready_epoch+
   (SELECT CASE WHEN next_phase IN ('paused','sealed') THEN 1 ELSE 0 END FROM arena_match_round_operations WHERE match_id=? AND operation_id=?)
   WHERE code=? AND EXISTS(${pending})`,matchId,operationId,code,...op),
  q(db,`UPDATE arena_match_round_operations SET applied=1 WHERE match_id=? AND operation_id=? AND actor_id=? AND fingerprint=? AND applied=0`,...op)
 ]);
 const replay=await one(db,`SELECT o.fingerprint,o.next_round AS round,o.next_generation AS generation,o.next_phase AS phase,o.next_deadline AS deadline
  FROM arena_match_round_operations o JOIN members m ON m.room_id=o.match_id AND m.player_id=?
  WHERE o.match_id=? AND o.operation_id=? AND o.actor_id=? AND o.applied=1 AND ${sessionFor('m.player_id')}`,
  actorId,matchId,operationId,actorId,sessionId,now);
 if(!replay){
  const exhausted=action==='resume'&&await one(db,`SELECT 1 FROM arena_matches am JOIN arena_lobbies l ON l.code=am.lobby_code
   JOIN rooms r ON r.id=am.id JOIN members m ON m.room_id=am.id AND m.player_id=l.owner_id
   JOIN arena_match_round_lifecycle rr ON rr.match_id=am.id AND rr.round=r.round
   WHERE l.code=? AND l.owner_id=? AND am.id=? AND am.ordinal>1 AND am.state='playing' AND l.state='open'
   AND r.round=? AND rr.generation=? AND rr.phase='paused' AND ${sessionFor('m.player_id')}
   AND NOT ${hasAnswers} AND NOT ${validCurrent} AND NOT (${unusedReplacement})`,
   code,actorId,matchId,round,generation,sessionId,now,replacement,replacement);
  return {ok:false,code:exhausted?'QUESTION_BANK_UNAVAILABLE':'TRANSITION_REFUSED'};
 }
 if(replay.fingerprint!==fp)return {ok:false,code:'OPERATION_CONFLICT'};
 const {fingerprint,...result}=replay;
 return {ok:true,roomCode:code,matchId,...result};
}
