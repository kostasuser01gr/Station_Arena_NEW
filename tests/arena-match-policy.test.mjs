import test from 'node:test';
import assert from 'node:assert/strict';
import {matchDecision} from '../worker/arena-match-policy.mjs';
function fixture(){
 const room={state:'open',code:'demo',revision:4,readyEpoch:2};
 const match={id:'match-one',state:'playing',targetRounds:5};
 const member={id:'member-one',active:true,host:true};
 const readiness=[{id:'one',active:true,present:true,ready:true,epoch:2},{id:'two',active:true,present:true,ready:true,epoch:2}];
 return {room,match,member,readiness,round:{number:1,phase:'open',deadline:30,generation:3},answerCount:0,now:31};
}
const decide=(f,action)=>matchDecision(f,{action,matchId:f.match.id,round:f.round.number,generation:f.round.generation,roomRevision:f.room.revision});
test('reported sparse participation cannot finish a game through deadline events',()=>{
 const f=fixture();
 for(const answers of [0,1,0,1,0]){
  f.answerCount=answers;
  const r=decide(f,'deadline');
  assert.equal(r.transition,answers?'review_round':'pause_empty_round');
  assert.equal(r.round,1);
 }
 f.round={...f.round,number:5,phase:'paused'};
 assert.equal(decide(f,'finish').code,'REVIEW_REQUIRED');
 assert.equal(decide(f,'resume').transition,'reopen_same_round_with_new_generation');
 assert.equal(decide(f,'submit').code,'ROUND_CLOSED');
});
test('explicit reviewed completion does not close the room and rematch requires current ready participants',()=>{
 const f=fixture();f.round={...f.round,number:5,phase:'review'};f.answerCount=2;
 assert.equal(decide(f,'finish').transition,'finish_match');
 f.match.state='finished';f.readiness[1].present=false;
 assert.equal(decide(f,'start').code,'NOT_READY');
 f.readiness[1].present=true;
 assert.deepEqual(decide(f,'start'),{ok:true,transition:'create_match',roomCode:'demo'});
 assert.equal(matchDecision({...f,match:{...f.match,id:'match-two',state:'playing'}},{action:'submit',matchId:'match-one',round:5,generation:3}).code,'STALE_MATCH_ROUND');
});
test('a late stale generation or non-host cannot advance',()=>{
 const f=fixture();f.round.phase='review';f.answerCount=1;
 assert.equal(matchDecision(f,{action:'next',matchId:'match-one',round:1,generation:2}).code,'STALE_MATCH_ROUND');
 f.member.host=false;
 assert.equal(decide(f,'next').code,'HOST_ONLY');
});

test('additive D1 shape can keep one stable lobby and separate legacy/rematch identity',async()=>{
 const {DatabaseSync}=await import('node:sqlite');const {readFileSync}=await import('node:fs');
 const db=new DatabaseSync(':memory:');
 try{
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE players(id TEXT PRIMARY KEY); CREATE TABLE rooms(id TEXT PRIMARY KEY); CREATE TABLE attempts(id TEXT PRIMARY KEY,room_id TEXT REFERENCES rooms(id), points INTEGER);");
  const code='a'.repeat(24),next='b'.repeat(24),third='c'.repeat(24);
  db.exec("INSERT INTO players VALUES('host');");
  db.prepare('INSERT INTO rooms VALUES(?),(?),(?)').run(code,next,third);
  db.prepare('INSERT INTO attempts VALUES(?,?,?)').run('legacy-answer',code,120);
  const old=db.prepare('SELECT * FROM attempts').all();
  db.exec(readFileSync(new URL('../deployment/arena-match-model.candidate.sql',import.meta.url),'utf8'));
  db.prepare("INSERT INTO arena_lobbies(code,legacy_room_id,owner_id) VALUES(?,?,'host')").run(code,code);
  db.prepare("INSERT INTO arena_matches VALUES(?,?,1,'finished',5),(?,?,2,'playing',5)").run(code,code,next,code);
  assert.throws(()=>db.prepare("INSERT INTO arena_matches VALUES(?,?,3,'playing',5)").run(third,code));
  assert.deepEqual(db.prepare('SELECT * FROM attempts').all(),old);
  assert.equal(db.prepare('SELECT count(*) n FROM arena_matches WHERE lobby_code=?').get(code).n,2);
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
 }finally{db.close()}
});

test('transactional rematch keeps the join code, enforces readiness, deduplicates retries, and never rewrites scores',async()=>{
 const {DatabaseSync}=await import('node:sqlite');const {readFileSync}=await import('node:fs');
 const {adoptLegacyLobby,recordLobbyPresence,markLobbyReady,startRematch}=await import('../worker/arena-match-store.mjs');
 const sqlite=new DatabaseSync(':memory:');
 try{
  sqlite.exec("PRAGMA foreign_keys=ON; CREATE TABLE players(id TEXT PRIMARY KEY,active INTEGER DEFAULT 1); CREATE TABLE sessions(id TEXT PRIMARY KEY,player_id TEXT,expires INTEGER); CREATE TABLE rooms(id TEXT PRIMARY KEY,host TEXT,created INTEGER,status TEXT DEFAULT 'lobby',round INTEGER DEFAULT 0,deadline INTEGER DEFAULT 0); CREATE TABLE members(room_id TEXT,player_id TEXT,PRIMARY KEY(room_id,player_id)); CREATE TABLE attempts(id TEXT PRIMARY KEY,room_id TEXT REFERENCES rooms(id), points INTEGER);");
  const code='a'.repeat(24),next='b'.repeat(24),other='c'.repeat(24), now=1700000000000;
  sqlite.exec("INSERT INTO players(id) VALUES('host'),('guest'),('outsider'); INSERT INTO sessions SELECT id,id,2000000000000 FROM players;");
  sqlite.prepare("INSERT INTO rooms(id,host,created,status) VALUES(?,'host',?,'finished')").run(code,now-30000);
  sqlite.prepare("INSERT INTO members VALUES(?,'host'),(?,'guest')").run(code,code);
  sqlite.prepare('INSERT INTO attempts VALUES(?,?,?)').run('legacy-answer',code,120);
  const old=sqlite.prepare('SELECT * FROM attempts').all();
  sqlite.exec(readFileSync(new URL('../deployment/arena-match-model.candidate.sql',import.meta.url),'utf8'));
  sqlite.exec(readFileSync(new URL('../migrations/0004_room_event_journal.sql',import.meta.url),'utf8'));
  const wrap=(sql,params=[])=>({bind:(...args)=>wrap(sql,args), first:()=>sqlite.prepare(sql).get(...params)??null,run:()=>({meta:{changes:Number(sqlite.prepare(sql).run(...params).changes)}})});
  const db={prepare:wrap,batch:async stmts=>{sqlite.exec('BEGIN');try{const out=stmts.map(s=>s.run());sqlite.exec('COMMIT');return out}catch(e){sqlite.exec('ROLLBACK');throw e}}};
  assert.equal(await adoptLegacyLobby(db,{code,actorId:'outsider',sessionId:'outsider',now}),null);
  assert.equal((await adoptLegacyLobby(db,{code,actorId:'host',sessionId:'host',now})).code,code);
  assert.equal(await recordLobbyPresence(db,{code,actorId:'host',sessionId:'host',now}),true);
  assert.equal(await recordLobbyPresence(db,{code,actorId:'guest',sessionId:'guest',now}),true);
  const op={code,actorId:'host',sessionId:'host',revision:0,matchId:next,now,operationId:'9a760801-bc84-4194-a52c-c538595dcdf0'};
  assert.equal(await markLobbyReady(db,{code,actorId:'host',sessionId:'host',epoch:1,now}),true);
  assert.equal(await markLobbyReady(db,{code,actorId:'outsider',sessionId:'outsider',epoch:1,now}),false);
  assert.deepEqual(await startRematch(db,op),{ok:false,code:'NOT_READY_OR_STALE'});
  assert.equal(await markLobbyReady(db,{code,actorId:'guest',sessionId:'guest',epoch:1,now}),true);
  assert.deepEqual(await Promise.all([startRematch(db,op),startRematch(db,op)]),[{ok:true,roomCode:code,matchId:next},{ok:true,roomCode:code,matchId:next}]);
  assert.deepEqual(await startRematch(db,{...op,matchId:other}),{ok:false,code:'OPERATION_CONFLICT'});
  assert.deepEqual(await startRematch(db,{...op,matchId:other,operationId:'5ca0ae38-66b1-42b8-ba09-d8505ec30c12'}),{ok:false,code:'NOT_READY_OR_STALE'});
  assert.equal(sqlite.prepare('SELECT count(*) n FROM arena_matches').get().n,2);
  assert.equal(sqlite.prepare('SELECT count(*) n FROM members WHERE room_id=?').get(next).n,2);
  assert.deepEqual(sqlite.prepare('SELECT * FROM attempts').all(),old);
  assert.equal(sqlite.prepare('SELECT status FROM rooms WHERE id=?').get(code).status,'finished');
  assert.equal(sqlite.prepare('PRAGMA foreign_key_check').all().length,0);
 }finally{sqlite.close()}
});
