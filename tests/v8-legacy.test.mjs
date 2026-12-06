import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {normalizeAlias,normalizeRoster,provisionRegistry,replacePendingInvitation,suspendRegistryIdentity} from '../worker/v8-registry.mjs';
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
 const roster=await provisionRegistry(env.DB,[fixture(ids[0],'Δοκιμή',['Demo']),fixture(ids[1],'Demo',['Δοκιμή']),fixture(ids[2],'Other')]);
 async function call(path,data,session,foreign=false){
  const req=new Request(origin+'/api/'+path,{method:data===undefined?'GET':'POST',headers:{...(data===undefined?{}:{'Content-Type':'application/json',Origin:foreign?'https://other.invalid':origin}),...(session?{Cookie:session}:{})},body:data===undefined?undefined:JSON.stringify(data)});
  const r=(await v8Api(req,env))??(await v8Personal(req,env))??(await v8Legacy(req,env))??await app.fetch(req,env);
  return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0],headers:r.headers};
 }
 return {sqlite,env,ids,roster,call};
}


test('verified archive link requires current ownership and signed-out legacy proof; history remains private and unmerged',async()=>{
 const {sqlite,ids,roster,call}=await setup();try{
 const current=await call('login',{name:'Demo',invitation:roster.issued[0].code}),other=await call('login',{name:'Demo',invitation:roster.issued[1].code});
 const legacy=crypto.randomUUID(),secret='b'.repeat(64),legacyCookie='__Host-sa_new_session='+secret,t=Date.now();
 sqlite.prepare('INSERT INTO players(id,name,token_hash) VALUES(?,?,?)').run(legacy,'Synthetic old identity',await hash(legacy));
 sqlite.prepare("INSERT INTO participant_provenance VALUES(?,'test','synthetic-fixture-only',?)").run(legacy,t);
 sqlite.prepare('INSERT INTO sessions VALUES(?,?,?)').run(await hash(secret),legacy,t+3600000);
 sqlite.prepare('INSERT INTO attempts(id,player_id,question_id,answer,correct,points,created) VALUES(?,?,?,?,?,?,?)').run('legacy-attempt',legacy,'q0','a',1,120,t);
 const issued=await call('recovery/issue',{},legacyCookie);assert.equal(issued.status,200);
 const payload={operationId:crypto.randomUUID(),code:issued.data.code,confirm:true};
 assert.equal((await call('v8/legacy/link',payload)).status,401);
 assert.equal((await call('v8/legacy/link',payload,legacyCookie)).status,403);
 assert.equal((await call('v8/legacy/link',payload,current.cookie)).status,409);
 assert.equal((await call('logout',{},legacyCookie)).status,200);
 const r=await call('v8/legacy/link',payload,current.cookie);assert.equal(r.status,200);assert.equal(r.data.linkedCount,1);
 assert.equal((await call('v8/legacy/link',payload,current.cookie)).data.replayed,true);
 assert.equal((await call('v8/legacy/link',{...payload,operationId:crypto.randomUUID()},other.cookie)).status,409);
 assert.equal((await call('recovery/exchange',{code:issued.data.code})).status,401);
 const me=await call('me',undefined,current.cookie);assert.equal(me.status,200);assert.equal(me.data.totals.attempts,1);assert.equal(me.data.totals.xp,120);assert.equal(me.data.attempts[0].id,'legacy-attempt');assert.equal(me.data.mastered[0].id,'q0');
 assert.equal((await call('v8/history',undefined,current.cookie)).data.items.length,1);assert.equal((await call('v8/history',undefined,other.cookie)).data.items.length,0);
 assert.equal(sqlite.prepare('SELECT player_id FROM attempts WHERE id=?').get('legacy-attempt').player_id,legacy);
 assert.equal(sqlite.prepare('SELECT count(*) n FROM players').get().n,4);
 assert.equal(sqlite.prepare('SELECT count(*) n FROM participant_provenance WHERE player_id=?').get(legacy).n,1);
 assert.equal(sqlite.prepare('PRAGMA foreign_key_check').all().length,0);
 }finally{sqlite.close()}
});
test('real registry can link a verified UNKNOWN archive without reclassifying it; synthetic scope cannot claim it',async()=>{
 const {sqlite,env,roster,call}=await setup();try{
 const testOwner=await call('login',{name:'Demo',invitation:roster.issued[0].code});
 const id=crypto.randomUUID(),realRoster=await provisionRegistry(env.DB,[{...fixture(id,'Real Fixture'),classification:'real'}]);
 const realOwner=await call('login',{name:'Real Fixture',invitation:realRoster.issued[0].code});
 const legacy=crypto.randomUUID(),raw='c'.repeat(64),t=Date.now();
 sqlite.prepare('INSERT INTO players(id,name,token_hash) VALUES(?,?,?)').run(legacy,'Synthetic UNKNOWN',await hash(legacy));
 sqlite.prepare('INSERT INTO sessions VALUES(?,?,?)').run(await hash(raw),legacy,t+3600000);
 const old='__Host-sa_new_session='+raw,code=(await call('recovery/issue',{},old)).data.code;await call('logout',{},old);
 const payload={operationId:crypto.randomUUID(),code,confirm:true};
 assert.equal((await call('v8/legacy/link',payload,testOwner.cookie)).status,409);
 assert.equal((await call('v8/legacy/link',{...payload,operationId:crypto.randomUUID()},realOwner.cookie)).status,200);
 assert.equal(sqlite.prepare('SELECT count(*) n FROM participant_provenance WHERE player_id=?').get(legacy).n,0);
 assert.equal(sqlite.prepare('SELECT count(*) n FROM v8_legacy_links WHERE registry_player_id=?').get(id).n,1);
 }finally{sqlite.close()}
});
test('session revocation keeps current authenticated device and removes other sessions',async()=>{
 const {sqlite,roster,call}=await setup();try{
 const a=await call('login',{name:'Demo',invitation:roster.issued[0].code}),issued=await call('recovery/issue',{},a.cookie),b=await call('recovery/exchange',{code:issued.data.code});
 assert.equal((await call('v8/sessions/revoke-other',{},a.cookie)).status,200);
 assert.equal((await call('me',undefined,b.cookie)).status,401);assert.equal((await call('me',undefined,a.cookie)).status,200);
 }finally{sqlite.close()}
});
