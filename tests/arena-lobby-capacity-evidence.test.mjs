import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {adoptLegacyLobby,joinLobby,lobbySnapshot,markLobbyReady,recordLobbyPresence,startRematch} from '../worker/arena-match-store.mjs';

const code='c'.repeat(24), now=1760000000000;
const ctx=(id,at=now)=>({code,actorId:id,sessionId:'fixture-session-'+id,now:at});
test('25 new active players can reuse a lobby with 25 inactive historical members',async t=>{
 const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
 sql.exec('PRAGMA foreign_keys=ON');
 for(const path of ['migrations/0001.sql','migrations/0004_room_event_journal.sql','deployment/arena-match-model.candidate.sql','deployment/arena-managed-write-fence.candidate.sql']){
  sql.exec(readFileSync(new URL('../'+path,import.meta.url),'utf8'));
 }
 const actors=Array.from({length:50},(_,i)=>'fixture-'+String(i).padStart(2,'0'));
 const [owner,...rest]=actors.slice(0,25);
 const newcomers=actors.slice(25);
 for(const actor of actors){
  sql.prepare('INSERT INTO players(id,name,token_hash) VALUES(?,?,?)').run(actor,'Synthetic',actor+'-token');
  sql.prepare('INSERT INTO sessions(id,player_id,expires) VALUES(?,?,?)').run(ctx(actor).sessionId,actor,now+3600000);
 }
 sql.prepare("INSERT INTO rooms(id,host,created,status) VALUES(?,?,?,'finished')").run(code,owner,now-100000000);
 sql.prepare('INSERT INTO members(room_id,player_id) VALUES(?,?)').run(code,owner);
 const wrap=(query,parameters=[])=>({bind:(...args)=>wrap(query,args),first:()=>sql.prepare(query).get(...parameters)??null,
  run:()=>/^\s*SELECT\b/i.test(query)?{meta:{changes:0},results:sql.prepare(query).all(...parameters)}:{meta:{changes:Number(sql.prepare(query).run(...parameters).changes)}}});
 const db={prepare:wrap,batch:async stmts=>{sql.exec('BEGIN');try{const result=stmts.map(stmt=>stmt.run());sql.exec('COMMIT');return result;}catch(e){sql.exec('ROLLBACK');throw e;}}};
 await adoptLegacyLobby(db,ctx(owner));
 for(const id of rest)assert.ok(await joinLobby(db,ctx(id)));
 for(const id of [owner,...rest]){
  assert.equal(await recordLobbyPresence(db,ctx(id)),true);
  assert.equal(await markLobbyReady(db,{...ctx(id),epoch:1}),true);
 }
 const before=await lobbySnapshot(db,ctx(owner));
 assert.equal(before.readyCount,25);
 assert.equal(before.memberCount,25);
 const expired=now+90001;
 const after=await lobbySnapshot(db,ctx(owner,expired));
 assert.equal(sql.prepare(`SELECT count(*) AS n FROM arena_lobby_presence pr JOIN sessions s ON s.id=pr.session_id
  WHERE pr.lobby_code=? AND pr.seen_at>? AND pr.seen_at<=? AND s.expires>?`).get(code,expired-45000,expired,expired).n,0);
 assert.equal(after.readyCount,0);
 assert.equal(after.memberCount,25);
 // A fresh cohort must not consume or evict historical identities.
 assert.equal(await joinLobby(db,{...ctx(newcomers[0],expired),sessionId:'invalid-session'}),null);
 for(const id of newcomers)assert.ok(await joinLobby(db,ctx(id,expired)));
 const joined=await lobbySnapshot(db,ctx(owner,expired));
 assert.equal(joined.memberCount,50);
 const returning=await joinLobby(db,{...ctx(rest[0],expired),details:true});
 assert.equal(returning.changed,false);
 assert.equal(returning.view.memberCount,50);
 assert.equal(returning.view.revision,joined.revision);
 for(const id of newcomers){
  assert.equal(await recordLobbyPresence(db,ctx(id,expired)),true);
  assert.equal(await markLobbyReady(db,{...ctx(id,expired),epoch:1}),true);
 }
 const host=await lobbySnapshot(db,ctx(newcomers[0],expired));
 assert.equal(host.owner,1);
 assert.equal(host.readyCount,25);
 const matchId='d'.repeat(24);
 const result=await startRematch(db,{...ctx(newcomers[0],expired),revision:host.revision,matchId,operationId:'00000000-0000-4000-8000-000000000025'});
 assert.equal(result.ok,true);
 assert.equal(result.matchId,matchId);
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM members WHERE room_id=?').get(matchId).n,25);
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM arena_lobby_members').get().n,50);
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM members WHERE room_id=?').get(code).n,1);
 assert.equal(sql.prepare('SELECT status FROM rooms WHERE id=?').get(code).status,'finished');
 assert.equal((await lobbySnapshot(db,ctx(owner,expired))).memberCount,50);
 assert.deepEqual(sql.prepare('PRAGMA foreign_key_check').all(),[]);
});
