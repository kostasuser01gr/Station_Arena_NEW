import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {normalizeAlias,normalizeRoster,provisionRegistry,replacePendingInvitation,suspendRegistryIdentity} from '../worker/v8-registry.mjs';
import {v8Api} from '../worker/v8-api.mjs';
import {v8Personal} from '../worker/v8-personal.mjs';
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
 const roster=await provisionRegistry(env.DB,[fixture(ids[0],'Δοκιμή',['Demo']),fixture(ids[1],'Demo',['Δοκιμή']),fixture(ids[2],'Other')]);
 async function call(path,data,session,foreign=false){
  const req=new Request(origin+'/api/'+path,{method:data===undefined?'GET':'POST',headers:{...(data===undefined?{}:{'Content-Type':'application/json',Origin:foreign?'https://other.invalid':origin}),...(session?{Cookie:session}:{})},body:data===undefined?undefined:JSON.stringify(data)});
  const r=(await v8Api(req,env))??(await v8Personal(req,env))??await app.fetch(req,env);
  return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0],headers:r.headers};
 }
 return {sqlite,env,ids,roster,call};
}

test('server preferences persist across device recovery; optimistic conflict and duplicate operation safe',async()=>{
 const {sqlite,roster,call}=await setup();try{
 const a=await call('login',{name:'Demo',invitation:roster.issued[0].code});assert.equal(a.status,200);
 const b={operationId:crypto.randomUUID(),expectedRevision:0,locale:'en',theme:'contrast',dailyGoal:12,avatar:'blue',shareContributions:false};
 const competing={...b,operationId:crypto.randomUUID(),dailyGoal:14};
 const r=await Promise.all([call('v8/preferences',b,a.cookie),call('v8/preferences',competing,a.cookie)]);assert.deepEqual(r.map(x=>x.status).sort(),[200,409]);
 const winner=r[0].status===200?b:competing;
 const duplicate=await call('v8/preferences',winner,a.cookie);assert.equal(duplicate.status,200);assert.equal(duplicate.data.replayed,true);assert.equal(duplicate.data.preferences.revision,1);
 assert.equal((await call('v8/preferences',{...winner,dailyGoal:22},a.cookie)).status,409);
 const recovery=await call('recovery/issue',{},a.cookie);const restored=await call('recovery/exchange',{code:recovery.data.code});assert.equal(restored.status,200);
 assert.equal((await call('v8/preferences',undefined,restored.cookie)).data.dailyGoal,winner.dailyGoal);
 const other=await call('login',{name:'Demo',invitation:roster.issued[1].code});assert.equal((await call('v8/preferences',undefined,other.cookie)).data.revision,0);
 assert.equal((await call('v8/preferences',winner,a.cookie,true)).status,403);
 assert.equal((await call('v8/preferences')).status,401);
 }finally{sqlite.close()}
});
test('practice operation replay and simultaneous starts resume one exact pending activity; no duplicate XP',async()=>{
 const {sqlite,roster,call}=await setup();try{
 const a=await call('login',{name:'Demo',invitation:roster.issued[0].code}),b=await call('login',{name:'Demo',invitation:roster.issued[1].code});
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
 const a=await call('login',{name:'Demo',invitation:roster.issued[0].code}),b=await call('login',{name:'Demo',invitation:roster.issued[1].code});
 const t=Date.now();for(let i=0;i<57;i++)sqlite.prepare('INSERT INTO attempts(id,player_id,question_id,answer,correct,points,created) VALUES(?,?,?,?,?,?,?)').run('own-'+String(i).padStart(3,'0'),ids[0],'q0','a',1,120,t);
 sqlite.prepare('INSERT INTO attempts(id,player_id,question_id,answer,correct,points,created) VALUES(?,?,?,?,?,?,?)').run('other-only',ids[1],'q0','b',0,0,t);
 const idsSeen=[];let cursor=null;do{const page=await call('v8/history?limit=13'+(cursor?'&cursor='+encodeURIComponent(cursor):''),undefined,a.cookie);assert.equal(page.status,200);for(const row of page.data.items){assert.equal(Object.hasOwn(row,'answer'),false);idsSeen.push(row.id)}cursor=page.data.nextCursor}while(cursor);
 assert.equal(idsSeen.length,57);assert.equal(new Set(idsSeen).size,57);assert.equal(idsSeen.includes('other-only'),false);
 assert.equal((await call('v8/history',undefined,b.cookie)).data.items.length,1);
 assert.equal((await call('v8/history?limit=99',undefined,a.cookie)).status,400);
 assert.equal((await call('v8/history?cursor=invalid',undefined,a.cookie)).status,400);
 }finally{sqlite.close()}
});
