import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {normalizeAlias,normalizeRoster,provisionSyntheticSelfDeclaredRegistry as provisionSelfDeclaredRegistry} from '../worker/v8-registry.mjs';
import {v8Api} from '../worker/v8-api.mjs';
import {v8Personal} from '../worker/v8-personal.mjs';
import {v8Legacy} from '../worker/v8-legacy.mjs';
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
  const r=(await v8Api(req,env))??(await v8Personal(req,env))??(await v8Legacy(req,env))??await app.fetch(req,env);
  return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0],headers:r.headers};
 }
 return {sqlite,env,ids,roster,call};
}



test('legacy proof remains independently usable but cannot import history into self-declared quiz profiles',async()=>{
 const {sqlite,ids,call}=await setup();try{
  const quiz=await call('login',{name:'Demo One'}),legacy=crypto.randomUUID(),secret='b'.repeat(64),legacyCookie='__Host-sa_new_session='+secret,t=Date.now();
  assert.equal(quiz.status,200);
  sqlite.prepare('INSERT INTO players(id,name,token_hash) VALUES(?,?,?)').run(legacy,'Synthetic historical identity',await hash(legacy));
  sqlite.prepare('INSERT INTO sessions VALUES(?,?,?)').run(await hash(secret),legacy,t+3600000);
  sqlite.prepare('INSERT INTO attempts(id,player_id,question_id,answer,correct,points,created) VALUES(?,?,?,?,?,?,?)').run('legacy-attempt',legacy,'q0','a',1,120,t);
  const proof=await call('recovery/issue',{},legacyCookie);assert.equal(proof.status,200);
  const payload={operationId:crypto.randomUUID(),code:proof.data.code,confirm:true};
  await call('logout',{},legacyCookie);
  assert.equal((await call('v8/legacy/link',payload,quiz.cookie)).status,403);
  const restored=await call('recovery/exchange',{code:proof.data.code});assert.equal(restored.status,200);assert.equal(restored.data.profile.id,legacy);
  assert.equal((await call('recovery/exchange',{code:proof.data.code})).status,401);
  assert.equal((await call('me',undefined,restored.cookie)).data.totals.attempts,1);
  assert.equal((await call('me',undefined,quiz.cookie)).data.totals.attempts,0);
  assert.equal((await call('v8/history',undefined,quiz.cookie)).data.items.length,0);
  assert.equal(sqlite.prepare('SELECT count(*) n FROM v8_legacy_links').get().n,0);
  assert.equal(sqlite.prepare('SELECT count(*) n FROM participant_provenance WHERE player_id=?').get(legacy).n,0);
  assert.equal(sqlite.prepare('PRAGMA foreign_key_check').all().length,0);
 }finally{sqlite.close()}
});
test('quiz profile cannot issue or use recovery credentials or revoke other sessions',async()=>{
 const {sqlite,ids,call}=await setup();try{
  const a=await call('login',{name:'Demo One'}),b=await call('login',{name:'Demo One'}),t=Date.now(),code='c'.repeat(64);
  assert.equal((await call('recovery/issue',{},a.cookie)).status,403);
  assert.equal((await call('recovery/revoke',{},a.cookie)).status,403);
  sqlite.prepare('INSERT INTO recovery_credentials VALUES(?,?,?)').run(ids[0],await hash('station-arena-recovery-v1:'+code),t);
  assert.equal((await call('recovery/exchange',{code})).status,401);
  assert.equal((await call('v8/sessions/revoke-other',{},a.cookie)).status,403);
  assert.equal((await call('me',undefined,b.cookie)).status,200);
  assert.equal((await call('me',undefined,a.cookie)).status,200);
 }finally{sqlite.close()}
});
