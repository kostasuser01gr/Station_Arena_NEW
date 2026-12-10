import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {adoptLegacyLobby,recordLobbyPresence,joinLobby,lobbySnapshot,markLobbyReady,startRematch,transitionMatchRound} from '../worker/arena-match-store.mjs';

const code='a'.repeat(24), matchId='b'.repeat(24), NOW=1700000000000;
const op=n=>`f8be9848-b067-4091-9365-${String(n).padStart(12,'0')}`;
const ctx=(actorId,now=NOW)=>({code,actorId,now,sessionId:`${actorId}-session`});
const schema=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');

function fixture(){
 const sql=new DatabaseSync(':memory:');
 sql.exec("PRAGMA foreign_keys=ON");
 sql.exec(schema('migrations/0001.sql'));sql.exec(schema('migrations/0004_room_event_journal.sql'));sql.exec(schema('migrations/0004_room_event_journal.sql'));sql.exec(schema('deployment/arena-match-model.candidate.sql'));
 for(const actor of ['host','guest',...Array.from({length:25},(_,i)=>'p'+i)]){
  sql.prepare('INSERT INTO players(id,name,token_hash) VALUES(?,?,?)').run(actor,actor,actor+'-token');
  sql.prepare('INSERT INTO sessions VALUES(?,?,?)').run(actor+'-session',actor,NOW+3600000);
 }
 for(let i=1;i<=5;i++)sql.prepare("INSERT INTO questions VALUES(?,'cat',1,'prompt','[]','[]','[]','source',1)").run('q'+i);
 sql.prepare("INSERT INTO rooms(id,host,created,status) VALUES(?,'host',?,'finished')").run(code,NOW-86400000);
 sql.prepare("INSERT INTO members VALUES(?,'host'),(?,'guest')").run(code,code);
 sql.prepare("INSERT INTO attempts VALUES('legacy-answer','host','q1',?,1,'x',1,120,?)").run(code,NOW-86300000);
 const wrap=(query,parameters=[])=>({bind:(...args)=>wrap(query,args),first:()=>sql.prepare(query).get(...parameters)??null,
  run:()=>/^\s*SELECT\b/i.test(query)?{meta:{changes:0},results:sql.prepare(query).all(...parameters)}:{meta:{changes:Number(sql.prepare(query).run(...parameters).changes)}}});
 const db={prepare:wrap,batch:async stmts=>{sql.exec('BEGIN');try{const out=stmts.map(stmt=>stmt.run());sql.exec('COMMIT');return out}catch(e){sql.exec('ROLLBACK');throw e}}};
 const tr=(action,round,generation,n,now,actor='host',questionId)=>transitionMatchRound(db,{...ctx(actor,now),matchId,round,generation,action,questionId,operationId:op(n)});
 const ready=async(now,epoch)=>{
  for(const name of ['host','guest']){
   assert.ok(await recordLobbyPresence(db,ctx(name,now)));
   assert.equal(await markLobbyReady(db,{...ctx(name,now),epoch}),true);
  }
 };
 const start=async()=>{
  await adoptLegacyLobby(db,ctx('host'));
  await ready(NOW,1);
  assert.equal((await startRematch(db,{...ctx('host'),revision:0,matchId,operationId:op(0)})).ok,true);
 };
 return {sql,db,tr,ready,start};
}

test('joins require adoption and valid session, retain historical members, and never expose the prior match',async t=>{
 const {db,sql}=fixture();t.after(()=>sql.close());
 assert.equal(await joinLobby(db,ctx('p0')),null);
 await adoptLegacyLobby(db,ctx('host'));
 assert.equal(await lobbySnapshot(db,ctx('p0')),null);
 assert.equal(await joinLobby(db,{...ctx('p0'),sessionId:'host-session'}),null);
 assert.equal(await joinLobby(db,ctx('p0',NOW+3600000)),null);
 const result=await Promise.all(Array.from({length:25},(_,i)=>joinLobby(db,ctx('p'+i))));
 assert.equal(result.filter(Boolean).length,25);
 assert.equal((await joinLobby(db,ctx('p0'))).memberCount,27);
 const snapshot=await lobbySnapshot(db,ctx('host'));
 assert.equal(snapshot.matchId,null);assert.equal(snapshot.canPlay,0);assert.equal(snapshot.revision,25);
 assert.equal('attempts' in snapshot,false);
 // More historical memberships do not weaken the active-match roster or session guards.
 for(const actor of ['host','guest',...Array.from({length:25},(_,i)=>'p'+i)]){
  assert.ok(await recordLobbyPresence(db,ctx(actor)));
  assert.equal(await markLobbyReady(db,{...ctx(actor),epoch:1}),true);
 }
 const ready=await lobbySnapshot(db,ctx('host'));
 assert.equal(ready.readyCount,27);
 assert.equal((await startRematch(db,{...ctx('host'),revision:ready.revision,matchId,operationId:op(0)})).ok,false);
 assert.equal(sql.prepare('SELECT COUNT(*) n FROM rooms WHERE id=?').get(matchId).n,0);
 assert.equal(sql.prepare('SELECT COUNT(*) n FROM arena_lobby_members').get().n,27);
});

test('adoption releases a pristine legacy lobby but never replaces an active historical match',async t=>{
 const fresh=fixture(),active=fixture();t.after(()=>{fresh.sql.close();active.sql.close();});
 fresh.sql.prepare("UPDATE rooms SET status='lobby',round=0 WHERE id=?").run(code);
 const freshLegacy=fresh.sql.prepare('SELECT * FROM rooms WHERE id=?').get(code);
 await fresh.start();
 assert.equal(fresh.sql.prepare('SELECT state FROM arena_matches WHERE id=?').get(code).state,'abandoned');
 assert.deepEqual(fresh.sql.prepare('SELECT * FROM rooms WHERE id=?').get(code),freshLegacy);
 active.sql.prepare("UPDATE rooms SET status='active',round=1,deadline=? WHERE id=?").run(NOW+1000,code);
 const activeLegacy=active.sql.prepare('SELECT * FROM rooms WHERE id=?').get(code);
 await adoptLegacyLobby(active.db,ctx('host'));await active.ready(NOW,1);
 assert.equal((await lobbySnapshot(active.db,ctx('host'))).legacyBusy,1);
 assert.equal((await startRematch(active.db,{...ctx('host'),revision:0,matchId,operationId:op(0)})).ok,false);
 assert.deepEqual(active.sql.prepare('SELECT * FROM rooms WHERE id=?').get(code),activeLegacy);
 active.sql.prepare("UPDATE rooms SET status='finished' WHERE id=?").run(code);
 assert.equal((await lobbySnapshot(active.db,ctx('host'))).legacyBusy,0);
 assert.equal((await startRematch(active.db,{...ctx('host'),revision:0,matchId,operationId:op(0)})).ok,true);
 assert.equal(active.sql.prepare('SELECT state FROM arena_matches WHERE id=?').get(code).state,'finished');

});

test('sparse five-round incident cannot auto-finish; recover, finish explicitly, and retain legacy history',async t=>{
 const {db,sql,tr,ready,start}=fixture();t.after(()=>sql.close());
 const original=sql.prepare('SELECT * FROM attempts WHERE room_id=?').all(code);
 await start();
 const initial=await tr('open',0,0,1,NOW+1,'host','q1');
 assert.equal(initial.phase,'open');
 assert.deepEqual(await tr('open',0,0,1,NOW+2,'host','q5'),initial);
 assert.equal(sql.prepare("SELECT question_id FROM room_rounds WHERE room_id=? AND round=1").get(matchId).question_id,'q1');
 assert.equal(sql.prepare("SELECT count(*) n FROM room_events WHERE room_id=? AND kind='round'").get(matchId).n,1);
 assert.equal((await tr('deadline',1,1,2,NOW+45000,'guest')).ok,false);
 const expiries=await Promise.all([tr('deadline',1,1,3,NOW+45001,'guest'),tr('deadline',1,1,4,NOW+45001,'host')]);
 assert.equal(expiries.filter(r=>r.phase==='paused').length,1);
 assert.equal(expiries.filter(r=>!r.ok).length,1);
 assert.equal((await tr('finish',1,1,5,NOW+45002)).ok,false);
 assert.equal((await tr('resume',1,1,6,NOW+45002)).ok,false);
 await ready(NOW+45002,3);
 assert.equal((await lobbySnapshot(db,ctx('host',NOW+45002))).readyCount,2);
 assert.equal((await tr('resume',1,1,6,NOW+45002)).generation,2);
 assert.equal((await tr('deadline',1,1,7,NOW+90002,'guest')).ok,false);
 const current=await lobbySnapshot(db,ctx('guest',NOW+50000));
 assert.equal(current.code,code);assert.equal(current.matchId,matchId);assert.equal(current.round,1);
 assert.equal((await joinLobby(db,ctx('p0',NOW+50000))).matchId,null);
 for(let round=1;round<=5;round++){
  const at=NOW+45002+round*45000+(round-1), gen=round===1?2:1;
  sql.prepare("INSERT INTO attempts VALUES(?,'guest',?,?,?,'x',1,120,?)").run('answer-'+round,'q'+round,matchId,round,at-1);
  assert.equal((await tr('deadline',round,gen,10*round+1,at,'guest')).phase,'review');
  assert.equal((await tr('deadline',round,gen,10*round+2,at+1,'guest')).ok,false);
  const a=round===5?'finish':'next', q=round===5?undefined:'q'+(round+1);
  assert.equal((await tr(a,round,gen,10*round+3,at+1,'guest',q)).ok,false);
  const valid=await tr(a,round,gen,10*round+4,at+1,'host',q);
  assert.equal(valid.phase,round===5?'sealed':'open');
  assert.deepEqual(await tr(a,round,gen,10*round+4,at+2,'host',q),valid);
 }
 const snap=await lobbySnapshot(db,ctx('guest',NOW+300000));
 assert.equal(snap.state,'open');assert.equal(snap.matchId,null);
 assert.equal(snap.matchState,'finished');assert.equal(snap.lastFinishedMatchId,matchId);
 assert.equal((await lobbySnapshot(db,ctx('p0',NOW+300000))).lastFinishedMatchId,null);
 assert.equal(sql.prepare('SELECT count(*) n FROM attempts WHERE room_id=?').get(matchId).n,5);
 assert.deepEqual(sql.prepare('SELECT * FROM attempts WHERE room_id=?').all(code),original);
 assert.equal(sql.prepare('PRAGMA foreign_key_check').all().length,0);
});

test('failed side effect rolls back round operation and can safely retry',async t=>{
 const {sql,tr,start}=fixture();t.after(()=>sql.close());
 await start();
 sql.exec("CREATE TRIGGER reject_lifecycle BEFORE INSERT ON arena_match_round_lifecycle BEGIN SELECT raise(ABORT,'test rollback'); END");
 await assert.rejects(tr('open',0,0,1,NOW+1,'host','q1'),/test rollback/);
 assert.equal(sql.prepare('SELECT count(*) n FROM arena_match_round_operations').get().n,0);
 assert.equal(sql.prepare('SELECT count(*) n FROM room_rounds').get().n,0);
 sql.exec('DROP TRIGGER reject_lifecycle');
 assert.equal((await tr('open',0,0,1,NOW+1,'host','q1')).ok,true);
});

test('six-member match with two submissions pauses at first empty round even under later repeated deadline',async t=>{
 const {db,sql,tr}=fixture();t.after(()=>sql.close());
 await adoptLegacyLobby(db,ctx('host'));
 for(const actor of ['p0','p1','p2','p3'])assert.ok(await joinLobby(db,ctx(actor)));
 for(const actor of ['host','guest','p0','p1','p2','p3']){
  assert.ok(await recordLobbyPresence(db,ctx(actor)));
  assert.ok(await markLobbyReady(db,{...ctx(actor),epoch:1}));
 }
 assert.equal((await lobbySnapshot(db,ctx('host'))).readyCount,6);
 assert.ok((await startRematch(db,{...ctx('host'),revision:4,matchId,operationId:op(0)})).ok);
 let phase=await tr('open',0,0,1,NOW+1,'host','q1');
 assert.equal(phase.phase,'open');
 for(const round of [1,2]){
  sql.prepare("INSERT INTO attempts VALUES(?,?,?, ?,?,'x',1,120,?)")
   .run('sparse-'+round,round===1?'guest':'p0','q'+round,matchId,round,phase.deadline-1);
  assert.equal((await tr('deadline',round,1,10+round,phase.deadline,'p1')).phase,'review');
  phase=await tr('next',round,1,20+round,phase.deadline+1,'host','q'+(round+1));
  assert.equal(phase.phase,'open');
 }
 assert.equal((await tr('deadline',3,1,30,phase.deadline,'p2')).phase,'paused');
 const later=NOW+600000;
 for(const [index, round] of [3,4,5].entries())
  assert.equal((await tr('deadline',round,1,40+index,later,'p3')).ok,false);
 assert.equal((await tr('finish',5,1,44,later)).ok,false);
 const snap=await lobbySnapshot(db,ctx('host',later));
 assert.deepEqual({phase:snap.phase,round:snap.round,state:snap.matchState,members:snap.memberCount},
  {phase:'paused',round:3,state:'playing',members:6});
 assert.equal(sql.prepare('SELECT count(*) n FROM attempts WHERE room_id=?').get(matchId).n,2);
});

test('foreground leases require currently valid sessions and stale readiness never starts a match',async t=>{
 const {db,sql}=fixture();t.after(()=>sql.close());
 await adoptLegacyLobby(db,ctx('host'));
 assert.equal(await markLobbyReady(db,{...ctx('guest'),epoch:1}),false);
 assert.equal(await recordLobbyPresence(db,{...ctx('guest'),sessionId:'host-session'}),false);
 for(const actor of ['host','guest']){
  assert.ok(await recordLobbyPresence(db,ctx(actor)));
  assert.ok(await markLobbyReady(db,{...ctx(actor),epoch:1}));
 }
 assert.equal((await lobbySnapshot(db,ctx('host',NOW+44999))).readyCount,2);
 assert.equal((await lobbySnapshot(db,ctx('host',NOW+45000))).readyCount,0);
 assert.equal((await startRematch(db,{...ctx('host',NOW+45000),revision:0,matchId,operationId:op(0)})).ok,false);
 assert.equal((await lobbySnapshot(db,ctx('host',NOW))).readyCount,2);
 sql.prepare('DELETE FROM sessions WHERE id=?').run('guest-session');
 assert.equal((await lobbySnapshot(db,ctx('host',NOW))).readyCount,1);
 assert.equal(await recordLobbyPresence(db,ctx('guest',NOW+100)),false);
});

test('foreground leases signal only readiness restoration and actual host succession',async t=>{
 const {db,sql}=fixture();t.after(()=>sql.close());
 await adoptLegacyLobby(db,ctx('host'));
 async function presence(actor,time,sessionId=actor+'-session'){
  return recordLobbyPresence(db,{...ctx(actor,NOW+time),sessionId,details:true});
 }
 assert.deepEqual(await presence('guest',0),{member:true,changed:false});
 assert.ok(await markLobbyReady(db,{...ctx('guest'),epoch:1}));
 assert.deepEqual(await presence('guest',30000),{member:true,changed:false});
 assert.deepEqual(await presence('guest',75000),{member:true,changed:true});
 assert.deepEqual(await presence('guest',89999),{member:true,changed:false});
 assert.deepEqual(await presence('guest',90000),{member:true,changed:true});
 assert.deepEqual(await presence('guest',90001),{member:true,changed:false});
 assert.deepEqual(await presence('guest',90002,'invalid'),{member:false,changed:false});
 assert.equal((await lobbySnapshot(db,ctx('guest',NOW+90002))).owner,1);
});

test('host succession in the lobby changes no historical room or match',async t=>{
 const {db,sql}=fixture();t.after(()=>sql.close());
 await adoptLegacyLobby(db,ctx('host'));
 const legacy=sql.prepare('SELECT * FROM rooms WHERE id=?').get(code);
 assert.ok(await recordLobbyPresence(db,ctx('guest',NOW+89999)));
 assert.equal((await lobbySnapshot(db,ctx('guest',NOW+89999))).owner,0);
 await Promise.all(['guest','guest'].map(a=>recordLobbyPresence(db,ctx(a,NOW+90000))));
 assert.equal((await lobbySnapshot(db,ctx('guest',NOW+90000))).owner,1);
 assert.equal(sql.prepare('SELECT revision FROM arena_lobbies WHERE code=?').get(code).revision,1);
 assert.deepEqual(sql.prepare('SELECT * FROM rooms WHERE id=?').get(code),legacy);
});

test('host succession waits 90s and atomically chooses a verified enrolled member',async t=>{
 const {db,sql,tr,start}=fixture();t.after(()=>sql.close());
 await start();
 assert.ok(await joinLobby(db,ctx('p0')));
 const initial=await tr('open',0,0,1,NOW+1,'host','q1');
 assert.equal(initial.phase,'open');
 assert.ok(await recordLobbyPresence(db,ctx('p0',NOW+89999)));
 assert.ok(await recordLobbyPresence(db,ctx('guest',NOW+89999)));
 assert.equal((await lobbySnapshot(db,ctx('host',NOW+89999))).owner,1);
 assert.equal((await lobbySnapshot(db,ctx('guest',NOW+89999))).owner,0);
 await Promise.all(['guest','guest','p0','p0'].map(a=>recordLobbyPresence(db,ctx(a,NOW+90000))));
 assert.equal((await lobbySnapshot(db,ctx('guest',NOW+90000))).owner,1);
 assert.equal((await lobbySnapshot(db,ctx('p0',NOW+90000))).owner,0);
 assert.equal(sql.prepare('SELECT host FROM rooms WHERE id=?').get(matchId).host,'guest');
 assert.equal(sql.prepare('SELECT host FROM rooms WHERE id=?').get(code).host,'host');
 assert.equal(sql.prepare('SELECT revision FROM arena_lobbies').get().revision,4);
 assert.equal(sql.prepare("SELECT count(*) n FROM room_events WHERE room_id=? AND operation LIKE 'arena-host:%'").get(matchId).n,1);
 assert.ok(await recordLobbyPresence(db,ctx('host',NOW+90001)));
 assert.equal((await lobbySnapshot(db,ctx('guest',NOW+90001))).owner,1);
});

test('expired legacy active wrapper releases rematch at exact inactivity cutoff without altering history',async t=>{
 const {db,sql,ready}=fixture();t.after(()=>sql.close());
 const cutoff=NOW-86400000;
 sql.prepare("UPDATE rooms SET status='active',round=1,deadline=? WHERE id=?").run(cutoff,code);
 const oldRoom=sql.prepare('SELECT * FROM rooms WHERE id=?').get(code);
 const attempts=sql.prepare('SELECT * FROM attempts WHERE room_id=?').all(code);
 await adoptLegacyLobby(db,ctx('host',NOW-1));
 await ready(NOW-1,1);
 const attempt=(at)=>startRematch(db,{...ctx('host',at),revision:0,matchId,operationId:op(0)});
 assert.equal((await lobbySnapshot(db,ctx('host',NOW-1))).legacyBusy,1);
 assert.equal((await attempt(NOW-1)).ok,false);
 assert.equal((await lobbySnapshot(db,ctx('host',NOW))).legacyBusy,0);
 assert.equal((await attempt(NOW)).ok,true);
 assert.equal(sql.prepare('SELECT state FROM arena_matches WHERE id=?').get(code).state,'abandoned');
 assert.deepEqual(sql.prepare('SELECT * FROM rooms WHERE id=?').get(code),oldRoom);
 assert.deepEqual(sql.prepare('SELECT * FROM attempts WHERE room_id=?').all(code),attempts);
});

test('resume replaces only a withdrawn unanswered question and maintains exact generation/idempotency',async t=>{
 const {db,sql,tr,ready,start}=fixture();t.after(()=>sql.close());
 await start();
 const initial=await tr('open',0,0,1,NOW+1,'host','q1');
 assert.equal(initial.phase,'open');
 sql.prepare("UPDATE questions SET enabled=0 WHERE id='q1'").run();
 assert.equal((await tr('deadline',1,1,2,initial.deadline,'guest')).phase,'paused');
 await ready(initial.deadline+1,3);
 assert.deepEqual(await tr('resume',1,1,3,initial.deadline+1,'host'),{ok:false,code:'QUESTION_BANK_UNAVAILABLE'});
 assert.equal(sql.prepare('SELECT phase FROM arena_match_round_lifecycle WHERE match_id=? AND round=1').get(matchId).phase,'paused');
 const resumed=await tr('resume',1,1,3,initial.deadline+1,'host','q2');
 assert.equal(resumed.generation,2);
 assert.deepEqual(await tr('resume',1,1,3,initial.deadline+2,'host','q3'),resumed);
 assert.equal(sql.prepare('SELECT question_id FROM room_rounds WHERE room_id=? AND round=1').get(matchId).question_id,'q2');
 assert.equal(sql.prepare('SELECT question_id FROM rooms WHERE id=?').get(matchId).question_id,'q2');
 assert.equal(sql.prepare('SELECT count(*) n FROM attempts WHERE room_id=?').get(matchId).n,0);
});

test('withdrawal after an accepted answer preserves original question and scores through review',async t=>{
 const {sql,tr,start}=fixture();t.after(()=>sql.close());
 await start();
 const initial=await tr('open',0,0,1,NOW+1,'host','q1');
 sql.prepare("INSERT INTO attempts VALUES('managed-answer','guest','q1',?,1,'x',1,120,?)").run(matchId,initial.deadline-1);
 const accepted=sql.prepare('SELECT * FROM attempts WHERE room_id=?').all(matchId);
 sql.prepare("UPDATE questions SET enabled=0 WHERE id='q1'").run();
 assert.equal((await tr('deadline',1,1,2,initial.deadline,'guest')).phase,'review');
 assert.equal((await tr('resume',1,1,3,initial.deadline+1,'host','q2')).ok,false);
 assert.equal((await tr('next',1,1,4,initial.deadline+1,'host','q2')).phase,'open');
 assert.equal(sql.prepare('SELECT question_id FROM room_rounds WHERE room_id=? AND round=1').get(matchId).question_id,'q1');
 assert.deepEqual(sql.prepare('SELECT * FROM attempts WHERE room_id=?').all(matchId),accepted);
});

test('managed transition submits one journal statement and writes one exact operation event',async t=>{
 const {db,sql,start}=fixture();t.after(()=>sql.close());
 await start();
 let planned=0;
 const wrappedDb={...db,prepare(query){if(/^\s*INSERT INTO room_events/i.test(query))planned++;return db.prepare(query);}};
 const payload={...ctx('host',NOW+1),matchId,round:0,generation:0,action:'open',questionId:'q1',operationId:op(1)};
 assert.equal((await transitionMatchRound(wrappedDb,payload)).phase,'open');
 assert.equal(planned,1);
 assert.equal(sql.prepare("SELECT count(*) n FROM room_events WHERE room_id=? AND operation=?").get(matchId,'arena-round:'+op(1)).n,1);
});

test('cutoff rematch rejects outsiders and coalesces competing owner operations without historical mutation',async t=>{
 const {db,sql,ready}=fixture();t.after(()=>sql.close());
 const cutoff=NOW-86400000;
 sql.prepare("UPDATE rooms SET status='active',round=1,deadline=? WHERE id=?").run(cutoff,code);
 const oldRoom=sql.prepare('SELECT * FROM rooms WHERE id=?').get(code);
 const oldAttempts=sql.prepare('SELECT * FROM attempts WHERE room_id=?').all(code);
 assert.equal(await adoptLegacyLobby(db,ctx('p0',NOW-1)),null);
 assert.ok(await adoptLegacyLobby(db,ctx('host',NOW-1)));
 await ready(NOW-1,1);
 const first={...ctx('host'),revision:0,matchId,operationId:op(80)};
 const second={...first,matchId:'c'.repeat(24),operationId:op(81)};
 assert.deepEqual(await startRematch(db,{...first,...ctx('p0')}),{ok:false,code:'NOT_READY_OR_STALE'});
 assert.deepEqual(await startRematch(db,{...first,...ctx('guest')}),{ok:false,code:'NOT_READY_OR_STALE'});
 assert.deepEqual(await startRematch(db,{...first,...ctx('host',NOW-1)}),{ok:false,code:'NOT_READY_OR_STALE'});
 assert.equal(sql.prepare('SELECT state FROM arena_matches WHERE id=?').get(code).state,'playing');
 const attempted=await Promise.all([startRematch(db,first),startRematch(db,second)]);
 assert.equal(attempted.filter(result=>result.ok).length,1);
 const winner=attempted[0].ok?first:second;
 assert.deepEqual(await startRematch(db,winner),{ok:true,roomCode:code,matchId:winner.matchId});
 assert.deepEqual(await startRematch(db,{...winner,matchId:'d'.repeat(24)}),{ok:false,code:'OPERATION_CONFLICT'});
 assert.equal(sql.prepare("SELECT count(*) n FROM arena_matches WHERE lobby_code=? AND state='playing'").get(code).n,1);
 assert.equal(sql.prepare('SELECT count(*) n FROM arena_match_operations WHERE lobby_code=?').get(code).n,1);
 assert.equal(sql.prepare('SELECT count(*) n FROM rooms').get().n,2);
 assert.deepEqual(sql.prepare('SELECT * FROM rooms WHERE id=?').get(code),oldRoom);
 assert.deepEqual(sql.prepare('SELECT * FROM attempts WHERE room_id=?').all(code),oldAttempts);
});

test('journal write failure atomically rolls back question replacement and receipt; same op retries exactly once',async t=>{
 const {sql,tr,ready,start}=fixture();t.after(()=>sql.close());
 await start();
 const initial=await tr('open',0,0,90,NOW+1,'host','q1');
 assert.equal(initial.phase,'open');
 sql.prepare("UPDATE questions SET enabled=0 WHERE id='q1'").run();
 assert.equal((await tr('deadline',1,1,91,initial.deadline,'guest')).phase,'paused');
 const now=initial.deadline+1;
 await ready(now,3);
 assert.deepEqual(await tr('resume',1,1,92,now,'guest','q2'),{ok:false,code:'TRANSITION_REFUSED'});
 const before=sql.prepare('SELECT * FROM rooms WHERE id=?').get(matchId);
 const oldRound=sql.prepare('SELECT * FROM arena_match_round_lifecycle WHERE match_id=?').get(matchId);
 const oldJournal=sql.prepare('SELECT * FROM room_events WHERE room_id=? ORDER BY revision').all(matchId);
 sql.exec("CREATE TRIGGER reject_test_journal BEFORE INSERT ON room_events BEGIN SELECT raise(ABORT,'test journal rollback'); END");
 await assert.rejects(tr('resume',1,1,92,now,'host','q2'),/test journal rollback/);
 assert.deepEqual(sql.prepare('SELECT * FROM rooms WHERE id=?').get(matchId),before);
 assert.deepEqual(sql.prepare('SELECT * FROM arena_match_round_lifecycle WHERE match_id=?').get(matchId),oldRound);
 assert.equal(sql.prepare('SELECT question_id FROM room_rounds WHERE room_id=? AND round=1').get(matchId).question_id,'q1');
 assert.deepEqual(sql.prepare('SELECT * FROM room_events WHERE room_id=? ORDER BY revision').all(matchId),oldJournal);
 assert.equal(sql.prepare("SELECT count(*) n FROM arena_match_round_operations WHERE operation_id=?").get(op(92)).n,0);
 sql.exec('DROP TRIGGER reject_test_journal');
 const requests=await Promise.all(Array.from({length:8},()=>tr('resume',1,1,92,now,'host','q2')));
 assert.ok(requests.every(result=>result.ok&&result.round===1&&result.generation===2));
 assert.deepEqual(sql.prepare('SELECT next_generation,applied FROM arena_match_round_operations WHERE operation_id=?').get(op(92)),
  Object.assign(Object.create(null),{next_generation:2,applied:1}));
 assert.equal(sql.prepare('SELECT question_id FROM room_rounds WHERE room_id=? AND round=1').get(matchId).question_id,'q2');
 const journal=sql.prepare('SELECT operation,revision FROM room_events WHERE room_id=? ORDER BY revision').all(matchId);
 assert.equal(journal.length,oldJournal.length+1);
 assert.equal(journal.at(-1).operation,'arena-round:'+op(92));
 assert.equal(journal.at(-1).revision,oldJournal.at(-1).revision+1);
 assert.equal(sql.prepare('SELECT count(*) n FROM attempts WHERE room_id=?').get(matchId).n,0);
 assert.equal(sql.prepare('PRAGMA foreign_key_check').all().length,0);
});
