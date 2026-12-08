import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {normalizeAlias,normalizeRoster,provisionSyntheticSelfDeclaredRegistry as provisionSelfDeclaredRegistry,replacePendingInvitation,suspendRegistryIdentity} from '../worker/v8-registry.mjs';
import {v8Api} from '../worker/v8-api.mjs';
import {v8Personal} from '../worker/v8-personal.mjs';
import {v8Activity} from '../worker/v8-activity.mjs';
import app,{hash} from '../worker/index.mjs';
const origin='https://station-arena.test';
function adapter(sqlite){
 function statement(sql,args=[]){return {bind:(...p)=>statement(sql,p),first:async()=>sqlite.prepare(sql).get(...args)??null,all:async()=>({results:sqlite.prepare(sql).all(...args)}),run:async()=>({meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}}),execute:()=>sqlite.prepare(sql).run(...args)}}
 return {prepare:sql=>statement(sql),batch:async stmts=>{sqlite.exec('BEGIN');try{const result=stmts.map(s=>s.execute());sqlite.exec('COMMIT');return result}catch(e){sqlite.exec('ROLLBACK');throw e}}};
}
const fixture=(id,name,aliases=[])=>({registryId:id,displayName:name,aliases,role:'member',classification:'test',evidenceRef:'synthetic-fixture-only'});
async function setup(){
 const sqlite=new DatabaseSync(':memory:');sqlite.exec('PRAGMA foreign_keys=ON;');
 for(const name of readdirSync('migrations').filter(x=>x.endsWith('.sql')).sort())sqlite.exec(readFileSync('migrations/'+name,'utf8'));
 const env={DB:adapter(sqlite)};
 for(let i=0;i<7;i++)sqlite.prepare('INSERT INTO questions VALUES(?,?,?,?,?,?,?,?,?)').run('q'+i,'synthetic',1,JSON.stringify({el:'Synthetic',en:'Synthetic'}),JSON.stringify([{id:'a',text:{el:'A',en:'A'}},{id:'b',text:{el:'B',en:'B'}}]),'a',JSON.stringify({el:'Synthetic',en:'Synthetic'}),'SYNTHETIC',1);
 const ids=[crypto.randomUUID(),crypto.randomUUID(),crypto.randomUUID()];
 const roster=await provisionSelfDeclaredRegistry(env.DB,[fixture(ids[0],'Δοκιμή',['Demo One']),fixture(ids[1],'Demo',['Demo Two']),fixture(ids[2],'Other')]);
 async function call(path,data,session,foreign=false){
  const req=new Request(origin+'/api/'+path,{method:data===undefined?'GET':'POST',headers:{...(data===undefined?{}:{'Content-Type':'application/json',Origin:foreign?'https://other.invalid':origin}),...(session?{Cookie:session}:{})},body:data===undefined?undefined:JSON.stringify(data)});
  const r=(await v8Api(req,env))??(await v8Personal(req,env))??(await v8Activity(req,env))??await app.fetch(req,env);
  return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0],headers:r.headers};
 }
 return {sqlite,env,ids,roster,call};
}


test('unified private activity history: expired, interrupted, completed, live, challenge and exact cursor',async()=>{
 const {sqlite,ids,roster,call}=await setup();try{
 const a=await call('login',{name:'Demo One'}),b=await call('login',{name:'Demo Two'});
 assert.equal(a.status,200);const t=Date.now();
 for(const [id,owner,started,expires] of [['expired',ids[0],t-20000,t-10000],['complete',ids[0],t-2000,t+10000],['active',ids[0],t-1000,t+100000],['foreign',ids[1],t-1000,t+100000]])sqlite.prepare('INSERT INTO practice VALUES(?,?,?,?,?)').run(id,owner,'q0',started,expires);
 sqlite.prepare('INSERT INTO attempts(id,player_id,question_id,answer,correct,points,created) VALUES(?,?,?,?,?,?,?)').run('complete',ids[0],'q0','a',1,120,t-1500);
 const exam=crypto.randomUUID();sqlite.prepare("INSERT INTO exams VALUES(?,?,?,?,'active')").run(exam,ids[0],t-1000,t+100000);sqlite.prepare('INSERT INTO exam_items VALUES(?,?,?)').run(exam,1,'q1');
 const expiredExam=crypto.randomUUID();sqlite.prepare("INSERT INTO exams VALUES(?,?,?,?,'active')").run(expiredExam,ids[0],t-20000,t-10000);
 for(const [id,status,created] of [['old-room','active',t-25*3600000],['returnable-room','active',t-7200000],['current-room','lobby',t-2000],['finished-room','finished',t-8000]]){sqlite.prepare('INSERT INTO rooms(id,host,status,created) VALUES(?,?,?,?)').run(id,ids[0],status,created);sqlite.prepare('INSERT INTO members VALUES(?,?)').run(id,ids[0]);}
 sqlite.prepare("INSERT INTO v8_team_items(id,audience,kind,title,description,target,creator_id,create_hash,created_at,state,closed_at) VALUES('team-test','test','challenge','Synthetic','',2,?, ?,?,'closed',?)").run(ids[0],'a'.repeat(64),t-5000,t-1000);
 sqlite.prepare("INSERT INTO v8_team_participation(item_id,player_id,joined_at) VALUES('team-test',?,?)").run(ids[0],t-4000);
 const rows=[];let cursor=null;do{const r=await call('v8/activity-history?limit=2'+(cursor?'&cursor='+encodeURIComponent(cursor):''),undefined,a.cookie);assert.equal(r.status,200);rows.push(...r.data.items);cursor=r.data.nextCursor}while(cursor);
 assert.equal(rows.length,10);assert.equal(new Set(rows.map(x=>x.key)).size,10);assert.equal(rows.some(x=>x.key.includes('foreign')),false);
 assert.equal(rows.find(x=>x.key==='practice:expired').state,'expired');assert.equal(rows.find(x=>x.key==='practice:complete').state,'completed');assert.equal(rows.find(x=>x.key==='practice:active').resumable,false);
 assert.equal(rows.find(x=>x.key==='exam:'+exam).resumable,true);assert.equal(rows.find(x=>x.key==='exam:'+expiredExam).state,'expired');
 assert.equal(rows.find(x=>x.key.startsWith('room:old-room')).state,'expired');assert.equal(rows.find(x=>x.key.startsWith('room:returnable-room')).resumable,true);assert.equal(rows.find(x=>x.key.startsWith('room:current-room')).resumable,true);assert.equal(rows.find(x=>x.kind==='collective_challenge').state,'interrupted');
 assert.equal((await call('v8/activity-history',undefined,b.cookie)).data.items.length,1);assert.equal((await call('v8/activity-history')).status,401);
 assert.equal(rows.some(x=>Object.hasOwn(x,'answer')),false);
 }finally{sqlite.close()}
});
test('individual challenge is idempotent and only completed practice counts; expiry never grants XP',async()=>{
 const {sqlite,ids,roster,call}=await setup();try{
 const a=await call('login',{name:'Demo One'});
 const body={operationId:crypto.randomUUID(),target:1};
 const r=await Promise.all([call('v8/individual-challenge/start',body,a.cookie),call('v8/individual-challenge/start',body,a.cookie)]);assert.ok(r.every(x=>x.status===200));assert.equal(r[0].data.id,r[1].data.id);
 assert.equal((await call('v8/individual-challenge/start',{...body,target:2},a.cookie)).status,409);
 assert.equal((await call('v8/individual-challenge/start',{operationId:crypto.randomUUID(),target:3},a.cookie)).status,409);
 const pr=await call('practice/new',{operationId:crypto.randomUUID()},a.cookie);assert.equal(pr.status,200);
 await call('practice/answer',{id:pr.data.id,option:'a'},a.cookie).then(x=>assert.equal(x.status,200));
 let page=await call('v8/activity-history',undefined,a.cookie);assert.equal(page.status,200);assert.equal(page.data.items.find(x=>x.kind==='individual_challenge').state,'completed');
 const next=await call('v8/individual-challenge/start',{operationId:crypto.randomUUID(),target:2},a.cookie);assert.equal(next.status,200);
 sqlite.prepare('UPDATE v8_individual_challenges SET created_at=?,expires_at=? WHERE id=?').run(Date.now()-20000,Date.now()-10000,next.data.id);
 page=await call('v8/activity-history',undefined,a.cookie);assert.equal(page.data.items.find(x=>x.key==='individual:'+next.data.id).state,'expired');
 assert.equal((await call('me',undefined,a.cookie)).data.totals.attempts,1);
 }finally{sqlite.close()}
});
test('authenticated managed recovery returns only the member’s open lobbies and one exact target for a historical match',async()=>{
 const {sqlite,env,ids,call}=await setup();
 try{
  sqlite.exec(readFileSync('deployment/arena-match-model.candidate.sql','utf8'));env.SA_ARENA_MODEL='1';
  const a=await call('login',{name:'Demo One'}),b=await call('login',{name:'Demo Two'}),c=await call('login',{name:'Other'});
  assert.equal(a.status,200);assert.equal(c.status,200);
  const own='a'.repeat(24),other='b'.repeat(24),closed='c'.repeat(24),finished='d'.repeat(24),active='e'.repeat(24);
  const created=Date.now()-3*86400000;
  for(const [code,owner,state] of [[own,ids[0],'open'],[other,ids[1],'open'],[closed,ids[0],'archived']]){
   sqlite.prepare('INSERT INTO arena_lobbies(code,owner_id,state) VALUES(?,?,?)').run(code,owner,state);
   sqlite.prepare('INSERT INTO arena_lobby_members(lobby_code,player_id) VALUES(?,?)').run(code,owner);
  }
  for(const [id,status,ordinal,state] of [[finished,'finished',2,'finished'],[active,'active',3,'playing']]){
   sqlite.prepare('INSERT INTO rooms(id,host,status,created) VALUES(?,?,?,?)').run(id,ids[0],status,created);
   sqlite.prepare('INSERT INTO members(room_id,player_id) VALUES(?,?)').run(id,ids[0]);
   sqlite.prepare('INSERT INTO arena_matches(id,lobby_code,ordinal,state,target_rounds) VALUES(?,?,?,?,?)').run(id,own,ordinal,state,5);
  }
  const before=sqlite.prepare('SELECT * FROM rooms ORDER BY id').all();
  assert.equal((await call('v8/arena-recovery')).status,401);
  assert.deepEqual((await call('v8/arena-recovery',undefined,a.cookie)).data,{lobbies:[{code:own}],nextCursor:null});
  assert.deepEqual((await call('v8/arena-recovery',undefined,b.cookie)).data,{lobbies:[{code:other}],nextCursor:null});
  assert.deepEqual((await call('v8/arena-recovery',undefined,c.cookie)).data,{lobbies:[],nextCursor:null});
  assert.equal((await call('v8/arena-recovery?cursor=invalid',undefined,a.cookie)).status,400);
  const {data:history}=await call('v8/activity-history',undefined,a.cookie);
  const saved=history.items.find(x=>x.key.startsWith(`room:${finished}:`)),current=history.items.find(x=>x.key.startsWith(`room:${active}:`));
  assert.equal(saved.lobbyCode,own);assert.equal(saved.state,'completed');assert.equal(saved.resumable,false);
  assert.equal(current.lobbyCode,own);assert.equal(current.state,'active');assert.equal(current.expiresAt,null);assert.equal(current.resumable,true);
  assert.deepEqual((await call('v8/activity-history',undefined,b.cookie)).data.items,[]);
  const {data:resume}=await call('v8/activities',undefined,a.cookie);
  assert.equal(resume.room.id,active);assert.equal(resume.room.lobbyCode,own);
  assert.equal((await call('v8/activities',undefined,b.cookie)).data.room,null);
  for(let i=0;i<11;i++){const code=i.toString(16).padStart(24,'0');
   sqlite.prepare('INSERT INTO arena_lobbies(code,owner_id) VALUES(?,?)').run(code,ids[0]);
   sqlite.prepare('INSERT INTO arena_lobby_members(lobby_code,player_id) VALUES(?,?)').run(code,ids[0]);
  }
  const list=(await call('v8/arena-recovery',undefined,a.cookie)).data;
  assert.equal(list.lobbies.length,10);assert.ok(list.nextCursor);
  const next=(await call('v8/arena-recovery?cursor='+list.nextCursor,undefined,a.cookie)).data;
  assert.equal(next.nextCursor,null);assert.equal(next.lobbies.length,2);
  assert.equal(new Set([...list.lobbies,...next.lobbies].map(x=>x.code)).size,12);
  assert.deepEqual(sqlite.prepare('SELECT * FROM rooms ORDER BY id').all(),before);
 }finally{sqlite.close()}
});
