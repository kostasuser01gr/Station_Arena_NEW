import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {recognitionKeys,provisionSyntheticSelfDeclaredRegistry as provisionSelfDeclaredRegistry,suspendRegistryIdentity} from '../worker/v8-registry.mjs';
import {v8Api} from '../worker/v8-api.mjs';
import {v8Personal} from '../worker/v8-personal.mjs';
import {v8Activity} from '../worker/v8-activity.mjs';
import {v8Legacy} from '../worker/v8-legacy.mjs';
import {v8Team} from '../worker/v8-team.mjs';
import app,{hash} from '../worker/index.mjs';
const origin='https://station-arena.test';
function adapter(sqlite){
 function statement(sql,args=[]){return {bind:(...p)=>statement(sql,p),first:async()=>sqlite.prepare(sql).get(...args)??null,all:async()=>({results:sqlite.prepare(sql).all(...args)}),run:async()=>({meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}}),execute:()=>sqlite.prepare(sql).run(...args)}}
 return {prepare:sql=>statement(sql),batch:async stmts=>{sqlite.exec('BEGIN');try{const result=stmts.map(s=>s.execute());sqlite.exec('COMMIT');return result}catch(e){sqlite.exec('ROLLBACK');throw e}}};
}

const fixture=(id,name,aliases=[],role='member')=>({registryId:id,displayName:name,aliases,role,classification:'test',evidenceRef:'synthetic-fixture-only'});
async function setup(){
 const sqlite=new DatabaseSync(':memory:');sqlite.exec('PRAGMA foreign_keys=ON;');
 for(const name of readdirSync('migrations').filter(x=>x.endsWith('.sql')).sort())sqlite.exec(readFileSync('migrations/'+name,'utf8'));
 for(let i=0;i<8;i++)sqlite.prepare('INSERT INTO questions VALUES(?,?,?,?,?,?,?,?,?)').run('q'+i,'synthetic',1,JSON.stringify({el:'Synthetic',en:'Synthetic'}),JSON.stringify([{id:'a',text:{el:'A',en:'A'}},{id:'b',text:{el:'B',en:'B'}}]),'a',JSON.stringify({el:'Synthetic',en:'Synthetic'}),'SYNTHETIC',1);
 const env={DB:adapter(sqlite)},ids=[crypto.randomUUID(),crypto.randomUUID(),crypto.randomUUID()];
 const entries=[fixture(ids[0],'Δοκιμή',['Demo One'],'operator'),fixture(ids[1],'Δοκιμή',['Demo Two']),fixture(ids[2],'Other')];
 const result=await provisionSelfDeclaredRegistry(env.DB,entries);
 async function call(path,data,session,foreign=false){
  const req=new Request(origin+'/api/'+path,{method:data===undefined?'GET':'POST',headers:{...(data===undefined?{}:{'Content-Type':'application/json',Origin:foreign?'https://other.invalid':origin}),...(session?{Cookie:session}:{})},body:data===undefined?undefined:JSON.stringify(data)});
  const r=(await v8Api(req,env))??(await v8Personal(req,env))??(await v8Team(req,env))??(await v8Legacy(req,env))??(await v8Activity(req,env))??await app.fetch(req,env);
  return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0],headers:r.headers};
 }
 return {sqlite,env,ids,entries,result,call};
}
test('name entry uses existing permanent IDs; no invitation, arbitrary selection or duplicate profile',async()=>{
 const {sqlite,ids,result,call}=await setup();try{
 assert.equal(result.count,3);assert.equal(result.collisionCount,2);assert.equal(result.invitationCount,0);
 assert.equal(sqlite.prepare('SELECT count(*) n FROM v8_activation_invitations').get().n,0);
 for(const name of ['ΔΟΚΙΜΉ','dokimi','Unknown'])assert.equal((await call('login',{name})).status,401);
 const a=await call('login',{name:'DÉMO ONE'}),b=await call('login',{name:'demo two'}),c=await call('login',{name:'OTHER'});
 for(const x of [a,b,c]){assert.equal(x.status,200);assert.equal(x.data.identityModel,'self-declared');assert.match(x.headers.get('set-cookie'),/HttpOnly; Secure; SameSite=Strict/);assert.equal(x.headers.get('cache-control'),'no-store')}
 assert.deepEqual([a.data.profile.id,b.data.profile.id,c.data.profile.id],ids);
 const concurrent=await Promise.all(Array.from({length:5},()=>call('login',{name:'Demo One'})));
 assert.ok(concurrent.every(x=>x.status===200&&x.data.profile.id===ids[0]));
 assert.equal(new Set(concurrent.map(x=>x.cookie)).size,5);
 assert.equal((await call('login',{name:'Demo Two'},a.cookie)).status,409);
 assert.equal((await call('login',{name:'demo one'},a.cookie)).cookie,undefined);
 assert.equal((await call('login',{name:'Other'},undefined,true)).status,403);
 assert.equal((await call('login',{name:'Other',invitation:'a'.repeat(64)})).status,401);
 assert.equal(sqlite.prepare('SELECT count(*) n FROM players').get().n,3);
 assert.equal(sqlite.prepare("SELECT count(*) n FROM v8_participant_registry WHERE role='operator'").get().n,0);
 }finally{sqlite.close()}
});
test('collision remains blocked when one matching participant is suspended; incomplete roster fails closed',async()=>{
 const {sqlite,env,ids,call}=await setup();try{
 await suspendRegistryIdentity(env.DB,ids[0]);
 assert.equal((await call('login',{name:'dokimi'})).status,401);
 assert.equal((await call('login',{name:'Demo One'})).status,401);
 assert.equal((await call('login',{name:'Demo Two'})).data.profile.id,ids[1]);
 await assert.rejects(()=>provisionSelfDeclaredRegistry(env.DB,[fixture(crypto.randomUUID(),'Extra')]));
 const empty=new DatabaseSync(':memory:');try{for(const n of readdirSync('migrations').filter(x=>x.endsWith('.sql')).sort())empty.exec(readFileSync('migrations/'+n,'utf8'));await assert.rejects(()=>provisionSelfDeclaredRegistry(adapter(empty),[fixture(crypto.randomUUID(),'Demo'),fixture(crypto.randomUUID(),'Demo')]),/unique name variation/);assert.equal(empty.prepare('SELECT count(*) n FROM players').get().n,0)}finally{empty.close()}
 }finally{sqlite.close()}
});
test('ordinary progress and preferences persist across name sessions; legacy, recovery credentials and admin remain isolated',async()=>{
 const {sqlite,ids,call}=await setup();try{
 const a=await call('login',{name:'Demo One'}),b=await call('login',{name:'Demo Two'});
 const old=crypto.randomUUID(),t=Date.now();sqlite.prepare('INSERT INTO players(id,name,token_hash) VALUES(?,?,?)').run(old,'Demo One',await hash(old));
 sqlite.prepare('INSERT INTO attempts(id,player_id,question_id,answer,correct,points,created) VALUES(?,?,?,?,?,?,?)').run('private-legacy',old,'q0','a',1,120,t);
 const practice=await call('practice/new',{operationId:crypto.randomUUID()},a.cookie);assert.equal(practice.status,200);
 assert.equal((await call('practice/answer',{id:practice.data.id,option:'a'},a.cookie)).status,200);
 const pref={operationId:crypto.randomUUID(),expectedRevision:0,locale:'en',theme:'dark',dailyGoal:7,avatar:'mint',shareContributions:false};
 assert.equal((await call('v8/preferences',pref,a.cookie)).status,200);
 const again=await call('login',{name:'demo one'});assert.equal(again.data.profile.id,ids[0]);
 assert.equal((await call('me',undefined,again.cookie)).data.totals.attempts,1);
 assert.equal((await call('v8/history',undefined,again.cookie)).data.items.length,1);
 assert.equal((await call('v8/preferences',undefined,again.cookie)).data.dailyGoal,7);
 assert.equal((await call('v8/history',undefined,b.cookie)).data.items.length,0);
 assert.equal((await call('v8/activity-history',undefined,again.cookie)).status,200);
 assert.equal((await call('v8/legacy/link',{code:'a'.repeat(64),confirm:true,operationId:crypto.randomUUID()},a.cookie)).status,403);
 assert.equal((await call('v8/sessions/revoke-other',{},a.cookie)).status,403);
 assert.equal((await call('recovery/issue',{},a.cookie)).status,403);
 assert.equal((await call('v8/team/items',{operationId:crypto.randomUUID(),kind:'announcement',title:'Synthetic forbidden',description:'',target:0},a.cookie)).status,403);
 assert.equal((await call('v8/team',undefined,a.cookie)).data.viewer.role,'member');
 // Simulated pre-existing private link must never leak to a quiz profile.
 sqlite.prepare('INSERT INTO v8_legacy_links VALUES(?,?,?,?,?)').run(old,ids[0],crypto.randomUUID(),'a'.repeat(64),t);
 assert.equal((await call('login',{name:'Demo One'})).status,401);
 assert.equal((await call('me',undefined,again.cookie)).data.totals.attempts,1);
 assert.equal((await call('v8/history',undefined,again.cookie)).data.items.length,1);
 assert.equal(sqlite.prepare('SELECT count(*) n FROM participant_provenance WHERE player_id=?').get(old).n,0);
 assert.equal(sqlite.prepare('PRAGMA foreign_key_check').all().length,0);
 }finally{sqlite.close()}
});
