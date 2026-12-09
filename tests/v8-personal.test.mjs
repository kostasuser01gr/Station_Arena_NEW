import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {normalizeAlias,normalizeRoster,provisionSyntheticSelfDeclaredRegistry as provisionSelfDeclaredRegistry,replacePendingInvitation,suspendRegistryIdentity} from '../worker/v8-registry.mjs';
import {v8Api} from '../worker/v8-api.mjs';
import {v8Personal} from '../worker/v8-personal.mjs';
import app,{hash} from '../worker/index.mjs';
const origin='https://station-arena.test';
function adapter(sqlite,before=()=>{}){
 function statement(sql,args=[]){return {sql,args,bind:(...p)=>statement(sql,p),first:async()=>sqlite.prepare(sql).get(...args)??null,all:async()=>({results:sqlite.prepare(sql).all(...args)}),run:async()=>{before([{sql,args}]);return {meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}}},execute:()=>sqlite.prepare(sql).run(...args)}}
 return {prepare:sql=>statement(sql),batch:async stmts=>{before(stmts);sqlite.exec('BEGIN');try{const result=stmts.map(s=>s.execute());sqlite.exec('COMMIT');return result}catch(e){sqlite.exec('ROLLBACK');throw e}}};
}
const fixture=(id,name,aliases=[])=>({registryId:id,displayName:name,aliases,role:'member',classification:'test',evidenceRef:'synthetic-fixture-only'});
async function setup(before=()=>{}){
 const sqlite=new DatabaseSync(':memory:');sqlite.exec('PRAGMA foreign_keys=ON;');
 for(const name of readdirSync('migrations').filter(x=>x.endsWith('.sql')).sort())sqlite.exec(readFileSync('migrations/'+name,'utf8'));
 const env={DB:adapter(sqlite,stmts=>before(sqlite,stmts))};
 for(let i=0;i<7;i++)sqlite.prepare('INSERT INTO questions VALUES(?,?,?,?,?,?,?,?,?)').run('q'+i,'synthetic',1,JSON.stringify({el:'Synthetic',en:'Synthetic'}),JSON.stringify([{id:'a',text:{el:'A',en:'A'}},{id:'b',text:{el:'B',en:'B'}}]),'a',JSON.stringify({el:'Synthetic',en:'Synthetic'}),'SYNTHETIC',1);
 const ids=[crypto.randomUUID(),crypto.randomUUID(),crypto.randomUUID()];
 const roster=await provisionSelfDeclaredRegistry(env.DB,[fixture(ids[0],'Δοκιμή',['Demo One']),fixture(ids[1],'Demo',['Demo Two']),fixture(ids[2],'Other')]);
 async function call(path,data,session,foreign=false){
  const req=new Request(origin+'/api/'+path,{method:data===undefined?'GET':'POST',headers:{...(data===undefined?{}:{'Content-Type':'application/json',Origin:foreign?'https://other.invalid':origin}),...(session?{Cookie:session}:{})},body:data===undefined?undefined:JSON.stringify(data)});
  const r=(await v8Api(req,env))??(await v8Personal(req,env))??await app.fetch(req,env);
  return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0],headers:r.headers};
 }
 return {sqlite,env,ids,roster,call};
}

test('server preferences persist across self-declared sessions; optimistic conflict and duplicate operation safe',async()=>{
 const {sqlite,roster,call}=await setup();try{
 const a=await call('login',{name:'Demo One'});assert.equal(a.status,200);
 const b={operationId:crypto.randomUUID(),expectedRevision:0,locale:'en',theme:'contrast',dailyGoal:12,avatar:'blue',shareContributions:false};
 const competing={...b,operationId:crypto.randomUUID(),dailyGoal:14};
 const r=await Promise.all([call('v8/preferences',b,a.cookie),call('v8/preferences',competing,a.cookie)]);assert.deepEqual(r.map(x=>x.status).sort(),[200,409]);
 const winner=r[0].status===200?b:competing;
 const duplicate=await call('v8/preferences',winner,a.cookie);assert.equal(duplicate.status,200);assert.equal(duplicate.data.replayed,true);assert.equal(duplicate.data.preferences.revision,1);
 assert.equal((await call('v8/preferences',{...winner,dailyGoal:22},a.cookie)).status,409);
 const restored=await call('login',{name:'Demo One'});assert.equal(restored.status,200);
 assert.equal((await call('v8/preferences',undefined,restored.cookie)).data.dailyGoal,winner.dailyGoal);
 const other=await call('login',{name:'Demo Two'});assert.equal((await call('v8/preferences',undefined,other.cookie)).data.revision,0);
 assert.equal((await call('v8/preferences',winner,a.cookie,true)).status,403);
 assert.equal((await call('v8/preferences')).status,401);
 }finally{sqlite.close()}
});
test('practice operation replay and simultaneous starts resume one exact pending activity; no duplicate XP',async()=>{
 const {sqlite,roster,call}=await setup();try{
 const a=await call('login',{name:'Demo One'}),b=await call('login',{name:'Demo Two'});
 const op={operationId:crypto.randomUUID(),category:null,review:false,spaced:false};
 const results=await Promise.all([call('practice/new',op,a.cookie),call('practice/new',{...op,operationId:crypto.randomUUID()},a.cookie)]);
 assert.ok(results.every(x=>x.status===200));assert.equal(results[0].data.id,results[1].data.id);
 const id=results[0].data.id;assert.equal((await call('practice/new',op,a.cookie)).data.id,id);
 assert.equal((await call('practice/new',{...op,review:true},a.cookie)).status,409);
 const resumed=await call('v8/practice/resume',undefined,a.cookie);assert.equal(resumed.data.practice.id,id);assert.equal(Object.hasOwn(resumed.data.practice.question,'answer'),false);
 assert.equal((await call('v8/practice/resume',undefined,b.cookie)).data.practice,null);
 assert.equal((await call('practice/answer',{id,option:'a'},b.cookie)).status,404);
 assert.equal((await call('practice/answer',{id,option:'a'},a.cookie)).status,200);
 assert.equal((await call('practice/answer',{id,option:'a'},a.cookie)).status,200);
 assert.equal((await call('practice/new',op,a.cookie)).status,410);
 assert.equal((await call('me',undefined,a.cookie)).data.totals.attempts,1);
 const next=await call('practice/new',{...op,operationId:crypto.randomUUID()},a.cookie);assert.equal(next.status,200);assert.notEqual(next.data.id,id);
 assert.equal((await call('v8/activities',undefined,a.cookie)).data.practice.id,next.data.id);
 sqlite.prepare('UPDATE practice SET expires=0 WHERE id=?').run(next.data.id);
 assert.equal((await call('v8/practice/resume',undefined,a.cookie)).data.practice,null);
 }finally{sqlite.close()}
});
test('keyset history is complete, stable with equal timestamps, private, and excludes unfinished room attempts',async()=>{
 const {sqlite,ids,roster,call}=await setup();try{
 const a=await call('login',{name:'Demo One'}),b=await call('login',{name:'Demo Two'});
 const t=Date.now();for(let i=0;i<57;i++)sqlite.prepare('INSERT INTO attempts(id,player_id,question_id,answer,correct,points,created) VALUES(?,?,?,?,?,?,?)').run('own-'+String(i).padStart(3,'0'),ids[0],'q0','a',1,120,t);
 sqlite.prepare('INSERT INTO attempts(id,player_id,question_id,answer,correct,points,created) VALUES(?,?,?,?,?,?,?)').run('other-only',ids[1],'q0','b',0,0,t);
 const idsSeen=[];let cursor=null;do{const page=await call('v8/history?limit=13'+(cursor?'&cursor='+encodeURIComponent(cursor):''),undefined,a.cookie);assert.equal(page.status,200);for(const row of page.data.items){assert.equal(Object.hasOwn(row,'answer'),false);idsSeen.push(row.id)}cursor=page.data.nextCursor}while(cursor);
 assert.equal(idsSeen.length,57);assert.equal(new Set(idsSeen).size,57);assert.equal(idsSeen.includes('other-only'),false);
 assert.equal((await call('v8/history',undefined,b.cookie)).data.items.length,1);
 assert.equal((await call('v8/history?limit=99',undefined,a.cookie)).status,400);
 assert.equal((await call('v8/history?cursor=invalid',undefined,a.cookie)).status,400);
 }finally{sqlite.close()}
});

test('withdrawal between selection and write cannot create practice receipts, attempts or incomplete exams',async()=>{
 let arm=null, withdrawn=null;
 const {sqlite,call}=await setup((db,stmts)=>{
  const s=stmts.find(st=>arm==='practice-start'?st.sql.startsWith('INSERT INTO practice('):
   arm==='practice-answer'?st.sql.includes('INSERT OR IGNORE INTO attempts')&&st.sql.includes('FROM practice'):
   arm==='exam-start'?st.sql.startsWith('INSERT INTO exam_items'):
   arm==='exam-answer'?st.sql.startsWith('INSERT OR IGNORE INTO exam_answers'):false);
  if(!s)return;
  withdrawn=arm==='practice-start'||arm==='practice-answer'?s.args[2]:arm==='exam-start'?s.args[1]:
   db.prepare('SELECT question_id FROM exam_items WHERE exam_id=? AND position=?').get(s.args[5],s.args[0]).question_id;
  arm=null;
  assert.equal(db.prepare('UPDATE questions SET enabled=0 WHERE id=? AND enabled=1').run(withdrawn).changes,1);
 });
 const count=t=>sqlite.prepare('SELECT COUNT(*) n FROM '+t).get().n;
 try{
  const {cookie}=await call('login',{name:'Demo One'});
  const request={operationId:crypto.randomUUID()};
  arm='practice-start';
  const refused=await call('practice/new',request,cookie);
  assert.equal(refused.status,409);
  assert.equal(count('practice'),0);assert.equal(count('v8_practice_operations'),0);
  assert.equal(refused.data.code,'QUESTION_WITHDRAWN');
  const resumed=await call('practice/new',request,cookie);
  assert.equal(resumed.status,200);
  arm='practice-answer';
  const score=await call('practice/answer',{id:resumed.data.id,option:'a'},cookie);
  assert.equal(score.status,409);assert.equal(score.data.code,'QUESTION_WITHDRAWN');
  assert.equal(count('attempts'),0);
  arm='exam-start';
  const refusedExam=await call('exams/start',{},cookie);
  assert.equal(refusedExam.status,409);assert.equal(count('exams'),0);assert.equal(count('exam_items'),0);
  sqlite.prepare('UPDATE questions SET enabled=1 WHERE id=?').run(withdrawn);
  const started=await call('exams/start',{},cookie);
  assert.equal(started.status,200);
  const id=started.data.id;
  arm='exam-answer';
  const refusedAnswer=await call('exams/'+id+'/answer',{position:1,option:'a'},cookie);
  assert.equal(refusedAnswer.status,409);assert.equal(refusedAnswer.data.code,'QUESTION_WITHDRAWN');
  assert.equal(count('exam_answers'),0);assert.equal(count('attempts'),0);
  assert.equal(count('exam_items'),5);
 }finally{sqlite.close()}
});

test('V8 private mutations share a short burst window, never a daily learning lockout',async()=>{
 const {sqlite,ids,call}=await setup();try{
  const a=await call('login',{name:'Demo One'});assert.equal(a.status,200);
  const day=new Date().toISOString().slice(0,10);
  sqlite.prepare('INSERT INTO daily_budget VALUES(?,?,250) ON CONFLICT(player_id,day) DO UPDATE SET mutations=250').run(ids[0],day);
  const b={operationId:crypto.randomUUID(),expectedRevision:0,locale:'en',theme:'dark',dailyGoal:12,avatar:'blue',shareContributions:false};
  const pref=await call('v8/preferences',b,a.cookie);assert.equal(pref.status,200);
  const start=await call('practice/new',{operationId:crypto.randomUUID()},a.cookie);assert.equal(start.status,200);
  assert.equal(sqlite.prepare('SELECT mutations FROM daily_budget WHERE player_id=? AND day=?').get(ids[0],day).mutations,250);
  const row=sqlite.prepare('SELECT mutations FROM authenticated_activity_burst WHERE player_id=?').get(ids[0]);
  assert.equal(row.mutations,2);
  const replay=await call('v8/preferences',b,a.cookie);assert.equal(replay.status,200);assert.equal(replay.data.replayed,true);
  assert.equal(sqlite.prepare('SELECT mutations FROM authenticated_activity_burst WHERE player_id=?').get(ids[0]).mutations,2);
  sqlite.prepare('UPDATE authenticated_activity_burst SET window_start=?,mutations=119 WHERE player_id=?').run(Date.now(),ids[0]);
  const next={...b,operationId:crypto.randomUUID(),expectedRevision:1};
  assert.equal((await call('v8/preferences',next,a.cookie)).status,200);
  const denied=await call('v8/preferences',{...next,operationId:crypto.randomUUID(),expectedRevision:2},a.cookie);
  assert.equal(denied.status,429);assert.equal(denied.data.code,'ACTIVITY_BURST_PRESSURE');assert.equal(denied.headers.get('Retry-After'),'60');
  assert.equal((await call('v8/history',undefined,a.cookie)).status,200);
  sqlite.prepare('UPDATE authenticated_activity_burst SET window_start=0 WHERE player_id=?').run(ids[0]);
  assert.equal((await call('v8/preferences',{...next,operationId:crypto.randomUUID(),expectedRevision:2},a.cookie)).status,200);
  assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM authenticated_activity_burst WHERE player_id=?').get(ids[0]).n,1);
 }finally{sqlite.close()}
});
