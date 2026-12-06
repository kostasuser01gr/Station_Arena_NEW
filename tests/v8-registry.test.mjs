import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {normalizeAlias,transliterateAlias,recognitionKeys,normalizeRoster,provisionRegistry,replacePendingInvitation,suspendRegistryIdentity} from '../worker/v8-registry.mjs';
import {v8Api} from '../worker/v8-api.mjs';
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
 const ids=[crypto.randomUUID(),crypto.randomUUID(),crypto.randomUUID()];
 const roster=await provisionRegistry(env.DB,[fixture(ids[0],'Δοκιμή',['Demo']),fixture(ids[1],'Demo',['Δοκιμή']),fixture(ids[2],'Other')]);
 async function call(path,data,session,foreign=false){
  const req=new Request(origin+'/api/'+path,{method:data===undefined?'GET':'POST',headers:{...(data===undefined?{}:{'Content-Type':'application/json',Origin:foreign?'https://other.invalid':origin}),...(session?{Cookie:session}:{})},body:data===undefined?undefined:JSON.stringify(data)});
  const r=(await v8Api(req,env))??await app.fetch(req,env);
  return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0],headers:r.headers};
 }
 return {sqlite,env,ids,roster,call};
}
test('exact explicit first-name aliases normalize Unicode without fuzzy or mixed-script matching',()=>{
 assert.equal(normalizeAlias('  ΔΟΚΙΜΉ  '),'δοκιμη');
 assert.equal(normalizeAlias('Δοκιμή'.normalize('NFD')),'δοκιμη');
 assert.equal(normalizeAlias('DEMO'),'demo');
 for(const value of [null,'','a'.repeat(193),'Demo123','Dеmo','Dεmo','Demo\u202e','<script>'])assert.equal(normalizeAlias(value),null);
 const id=crypto.randomUUID();assert.throws(()=>normalizeRoster([fixture(id,'Demo'),fixture(id,'Other')]));
});
test('same-name collision, name-only and enumeration resistance; invitation selects exact preconfigured profile',async()=>{
 const {sqlite,ids,roster,call}=await setup();try{
 assert.equal(roster.collisionCount,3);
 const code=roster.issued[0].code;
 const nameOnly=await call('login',{name:'Demo'}),unknown=await call('login',{name:'Unknown',invitation:'a'.repeat(64)}),wrong=await call('login',{name:'Other',invitation:code});
 assert.equal(nameOnly.status,401);assert.equal(unknown.status,401);assert.equal(wrong.status,401);assert.deepEqual(nameOnly.data,unknown.data);assert.deepEqual(wrong.data,unknown.data);
 assert.equal((await call('login',{name:'Demo',invitation:code},undefined,true)).status,403);
 const a=await call('login',{name:'DÉMO',invitation:code});assert.equal(a.status,200);assert.equal(a.data.profile.id,ids[0]);assert.match(a.headers.get('set-cookie'),/HttpOnly; Secure; SameSite=Strict/);assert.equal(a.headers.get('cache-control'),'no-store');
 assert.equal((await call('login',{name:'Demo',invitation:code})).status,401);
 const b=await call('login',{name:'ΔΟΚΙΜΗ',invitation:roster.issued[1].code});assert.equal(b.status,200);assert.equal(b.data.profile.id,ids[1]);assert.notEqual(a.data.profile.id,b.data.profile.id);
 assert.equal(sqlite.prepare('SELECT count(*) n FROM players').get().n,3);
 assert.equal((await call('me',undefined,a.cookie)).data.profile.id,ids[0]);
 assert.equal((await call('me',undefined,b.cookie)).data.profile.id,ids[1]);
 }finally{sqlite.close()}
});
test('atomic one-use invitation under parallel exchange, active cookie cannot switch profile, expiry and rotation',async()=>{
 const {sqlite,env,ids,roster,call}=await setup();try{
 const code=roster.issued[0].code;
 const results=await Promise.all([call('login',{name:'Demo',invitation:code}),call('login',{name:'Demo',invitation:code})]);assert.deepEqual(results.map(r=>r.status).sort(),[200,401]);const a=results.find(r=>r.status===200);
 assert.equal((await call('login',{name:'Demo',invitation:roster.issued[1].code},a.cookie)).status,409);
 sqlite.prepare('UPDATE v8_activation_invitations SET issued_at=?,expires_at=? WHERE player_id=?').run(Date.now()-120000,Date.now()-1,ids[2]);
 assert.equal((await call('login',{name:'Other',invitation:roster.issued[2].code})).status,401);
 const replacement=await replacePendingInvitation(env.DB,ids[2]);
 assert.equal((await call('login',{name:'Other',invitation:replacement.code})).status,200);
 await assert.rejects(()=>replacePendingInvitation(env.DB,ids[2]));
 assert.equal(sqlite.prepare('SELECT count(*) n FROM sessions WHERE player_id=?').get(ids[0]).n,1);
 }finally{sqlite.close()}
});
test('reuse V7 one-time recovery for exact identity; suspension invalidates existing sessions and credentials',async()=>{
 const {sqlite,env,ids,roster,call}=await setup();try{
 const a=await call('login',{name:'Demo',invitation:roster.issued[0].code});assert.equal(a.status,200);
 const issued=await call('recovery/issue',{},a.cookie);assert.equal(issued.status,200);
 const recovered=await call('recovery/exchange',{code:issued.data.code});assert.equal(recovered.status,200);assert.equal(recovered.data.profile.id,ids[0]);
 assert.equal((await call('recovery/exchange',{code:issued.data.code})).status,401);
 await suspendRegistryIdentity(env.DB,ids[0]);assert.equal((await call('me',undefined,a.cookie)).status,401);assert.equal((await call('me',undefined,recovered.cookie)).status,401);
 assert.equal(sqlite.prepare('SELECT state FROM v8_participant_registry WHERE player_id=?').get(ids[0]).state,'suspended');
 }finally{sqlite.close()}
});
test('duplicate stable ID rolls back entire provisioning batch; historical unknown untouched; no FK violations',async()=>{
 const {sqlite,env,ids}=await setup();try{
 const historical=crypto.randomUUID();sqlite.prepare('INSERT INTO players(id,name,token_hash) VALUES(?,?,?)').run(historical,'Demo',await hash(historical));
 const extra=crypto.randomUUID();
 await assert.rejects(()=>provisionRegistry(env.DB,[fixture(extra,'Extra'),fixture(ids[0],'Duplicate')]));
 assert.equal(sqlite.prepare('SELECT count(*) n FROM players WHERE id=?').get(extra).n,0);
 assert.equal(sqlite.prepare('SELECT count(*) n FROM participant_provenance WHERE player_id=?').get(historical).n,0);
 assert.equal(sqlite.prepare('SELECT count(*) n FROM v8_participant_registry WHERE player_id=?').get(historical).n,0);
 assert.equal(sqlite.prepare('PRAGMA foreign_key_check').all().length,0);
 }finally{sqlite.close()}
});

test('deterministic cross-script recognition remains invitation-bound; no invented inverse aliases',async()=>{
 assert.deepEqual(recognitionKeys('Δοκιμή'),['δοκιμη','dokimi']);
 assert.deepEqual(recognitionKeys('Latin'),['latin']);
 assert.equal(transliterateAlias('Θεωρία'),'theoria');
 assert.equal(transliterateAlias('ΔΟΚΙΜΉ'.normalize('NFD')),'dokimi');
 assert.deepEqual(recognitionKeys('Δοκιμή',['Demo']),['δοκιμη','demo','dokimi']);
 assert.throws(()=>recognitionKeys('Demo',['Dеmo']));
 const {sqlite,ids,roster,call}=await setup();try{
  const a=await call('login',{name:'DOKÍMI',invitation:roster.issued[0].code});assert.equal(a.status,200);assert.equal(a.data.profile.id,ids[0]);
  const b=await call('login',{name:'dokimi',invitation:roster.issued[1].code});assert.equal(b.status,200);assert.equal(b.data.profile.id,ids[1]);
  assert.equal((await call('login',{name:'dokimi'})).status,401);
  assert.equal((await call('login',{name:'dokimi',invitation:roster.issued[2].code})).status,401);
  assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM players').get().n,3);
 }finally{sqlite.close()}
});

test('name-only recognition resumes only its existing authenticated stable identity, never creates a session or chooses a collision',async()=>{
 const {sqlite,ids,roster,call}=await setup();try{
  const owner=await call('login',{name:'Demo',invitation:roster.issued[0].code});
  const other=await call('login',{name:'Demo',invitation:roster.issued[1].code});
  const before=sqlite.prepare('SELECT count(*) n FROM sessions').get().n;
  for(const name of ['Demo','DOKÍMI','Other','Unknown']){
   const denied=await call('login',{name});assert.equal(denied.status,401);assert.equal(denied.cookie,undefined);assert.deepEqual(denied.data,{error:'Activation invalid or unavailable'});
  }
  const a=await call('login',{name:'DOKÍMI'},owner.cookie),b=await call('login',{name:'Demo'},other.cookie);
  assert.equal(a.status,200);assert.equal(b.status,200);assert.equal(a.data.profile.id,ids[0]);assert.equal(b.data.profile.id,ids[1]);assert.equal(a.cookie,undefined);
  assert.equal((await call('login',{name:'Other'},owner.cookie)).status,401);
  assert.equal((await call('login',{name:'Demo'},owner.cookie,true)).status,403);
  assert.equal(sqlite.prepare('SELECT count(*) n FROM sessions').get().n,before);
  assert.equal(sqlite.prepare('SELECT count(*) n FROM players').get().n,3);
  assert.equal(sqlite.prepare('PRAGMA foreign_key_check').all().length,0);
 }finally{sqlite.close()}
});
