import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {normalizeAlias,normalizeRoster,provisionRegistry,replacePendingInvitation,suspendRegistryIdentity} from '../worker/v8-registry.mjs';
import {v8Api} from '../worker/v8-api.mjs';
import {v8Personal} from '../worker/v8-personal.mjs';
import {v8Team} from '../worker/v8-team.mjs';
import app,{hash} from '../worker/index.mjs';
const origin='https://station-arena.test';
function adapter(sqlite){
 function statement(sql,args=[]){return {bind:(...p)=>statement(sql,p),first:async()=>sqlite.prepare(sql).get(...args)??null,all:async()=>({results:sqlite.prepare(sql).all(...args)}),run:async()=>({meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}}),execute:()=>sqlite.prepare(sql).run(...args)}}
 return {prepare:sql=>statement(sql),batch:async stmts=>{sqlite.exec('BEGIN');try{const result=stmts.map(s=>s.execute());sqlite.exec('COMMIT');return result}catch(e){sqlite.exec('ROLLBACK');throw e}}};
}
const fixture=(id,name,aliases=[],role='member',classification='test')=>({registryId:id,displayName:name,aliases,role,classification,evidenceRef:'synthetic-fixture-only'});
async function setup(){
 const sqlite=new DatabaseSync(':memory:');sqlite.exec('PRAGMA foreign_keys=ON;');
 for(const name of readdirSync('migrations').filter(x=>x.endsWith('.sql')).sort())sqlite.exec(readFileSync('migrations/'+name,'utf8'));
 const env={DB:adapter(sqlite)};
 for(let i=0;i<7;i++)sqlite.prepare('INSERT INTO questions VALUES(?,?,?,?,?,?,?,?,?)').run('q'+i,'synthetic',1,JSON.stringify({el:'Synthetic',en:'Synthetic'}),JSON.stringify([{id:'a',text:{el:'A',en:'A'}},{id:'b',text:{el:'B',en:'B'}}]),'a',JSON.stringify({el:'Synthetic',en:'Synthetic'}),'SYNTHETIC',1);
 const ids=[crypto.randomUUID(),crypto.randomUUID(),crypto.randomUUID()];
 const roster=await provisionRegistry(env.DB,[fixture(ids[0],'Δοκιμή',['Demo'],'operator','test'),fixture(ids[1],'Demo',['Δοκιμή']),fixture(ids[2],'Other',[],'operator','real')]);
 async function call(path,data,session,foreign=false){
  const req=new Request(origin+'/api/'+path,{method:data===undefined?'GET':'POST',headers:{...(data===undefined?{}:{'Content-Type':'application/json',Origin:foreign?'https://other.invalid':origin}),...(session?{Cookie:session}:{})},body:data===undefined?undefined:JSON.stringify(data)});
  const r=(await v8Api(req,env))??(await v8Personal(req,env))??(await v8Team(req,env))??await app.fetch(req,env);
  return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0],headers:r.headers};
 }
 return {sqlite,env,ids,roster,call};
}


const create=(kind='goal')=>({operationId:crypto.randomUUID(),kind,title:'Synthetic team objective',description:'Synthetic fixture only',target:kind==='announcement'?0:2});
// Isolated synthetic fixtures only. Not a production administration path or evidence.
function seedItem(sqlite,owner,scope,kind='goal'){
 const id=crypto.randomUUID().replace(/-/g,'');
 sqlite.prepare("INSERT INTO v8_team_items(id,audience,kind,title,description,target,creator_id,create_hash,created_at) VALUES(?,?,?,?,?,?,?,?,?)").run(id,scope,kind,'Synthetic team objective','Synthetic fixture only',kind==='announcement'?0:2,owner,'a'.repeat(64),Date.now());
 return {data:{id},status:200};
}
const part=(action,expectedRevision,share=false)=>({operationId:crypto.randomUUID(),action,expectedRevision,share});
test('team scope, independent admin boundary, unknown legacy denial and no private fields',async()=>{
 const {sqlite,ids,roster,call}=await setup();try{
 const op=await call('login',{name:'Demo',invitation:roster.issued[0].code}),member=await call('login',{name:'Demo',invitation:roster.issued[1].code}),real=await call('login',{name:'Other',invitation:roster.issued[2].code});
 assert.equal((await call('v8/team')).status,401);
 const legacy=crypto.randomUUID(),raw='a'.repeat(64);sqlite.prepare('INSERT INTO players(id,name,token_hash) VALUES(?,?,?)').run(legacy,'Legacy unknown',await hash(legacy));sqlite.prepare('INSERT INTO sessions VALUES(?,?,?)').run(await hash(raw),legacy,Date.now()+3600000);
 assert.equal((await call('v8/team',undefined,'__Host-sa_new_session='+raw)).status,403);
 assert.equal((await call('v8/team/items',create(),member.cookie)).status,403);
 const payload=create();
 for(const actor of [op,member,real])assert.equal((await call('v8/team/items',payload,actor.cookie)).status,403);
 assert.equal(sqlite.prepare('SELECT count(*) n FROM v8_team_items').get().n,0);
 const item=seedItem(sqlite,ids[0],'test'),realItem=seedItem(sqlite,ids[2],'real','announcement');
 const team=await call('v8/team',undefined,member.cookie);assert.equal(team.status,200);assert.equal(team.data.scope,'test');assert.equal(team.data.viewer.role,'member');assert.equal(team.data.directory.length,2);assert.equal(team.data.items.length,1);assert.equal(team.data.analytics.suppressed,true);assert.equal(team.data.items[0].id,item.data.id);
 assert.deepEqual(Object.keys(team.data.directory[0]),['displayName']);
 assert.equal(JSON.stringify(team.data).includes('Legacy unknown'),false);
 const realView=await call('v8/team',undefined,real.cookie);assert.equal(realView.data.viewer.role,'member');assert.equal(realView.data.items.length,1);assert.equal(realView.data.items[0].id,realItem.data.id);
 assert.equal((await call('v8/team/items/'+item.data.id+'/participation',part('join',0),real.cookie)).status,409);
 assert.equal((await call('v8/team/items/'+item.data.id+'/close',{operationId:crypto.randomUUID(),expectedRevision:0},member.cookie)).status,403);
 for(const actor of [op,member,real])assert.equal((await call('v8/team/items/'+item.data.id+'/close',{operationId:crypto.randomUUID(),expectedRevision:0},actor.cookie)).status,403);
 assert.equal(sqlite.prepare('SELECT state FROM v8_team_items WHERE id=?').get(item.data.id).state,'open');
 assert.equal((await call('v8/team/items',create(),op.cookie,true)).status,403);
 }finally{sqlite.close()}
});
test('atomic collaboration receipts, duplicate completions, explicit visibility and no XP inflation',async()=>{
 const {sqlite,ids,roster,call}=await setup();try{
 const op=await call('login',{name:'Demo',invitation:roster.issued[0].code}),member=await call('login',{name:'Demo',invitation:roster.issued[1].code});
 const item=seedItem(sqlite,ids[0],'test'),path='v8/team/items/'+item.data.id+'/participation';
 const join=part('join',0),race=await Promise.all([call(path,join,member.cookie),call(path,join,member.cookie)]);assert.ok(race.every(x=>x.status===200));assert.equal(race[0].data.own.revision,1);
 assert.equal((await call(path,part('complete',1,true),member.cookie)).status,403);
 const prefs={operationId:crypto.randomUUID(),expectedRevision:0,locale:'el',theme:'dark',dailyGoal:5,avatar:'mint',shareContributions:true};assert.equal((await call('v8/preferences',prefs,member.cookie)).status,200);
 const complete=part('complete',1,true),comp=await Promise.all([call(path,complete,member.cookie),call(path,complete,member.cookie)]);assert.ok(comp.every(x=>x.status===200));assert.equal(comp[0].data.own.state,'completed');assert.equal(comp[0].data.own.revision,2);
 let team=await call('v8/team',undefined,op.cookie);assert.equal(team.data.items[0].completed,1);assert.equal(team.data.feed.length,1);assert.equal((await call('me',undefined,member.cookie)).data.totals.xp,0);assert.equal((await call('me',undefined,op.cookie)).data.totals.xp,0);
 assert.equal((await call('v8/preferences',{...prefs,operationId:crypto.randomUUID(),expectedRevision:1,shareContributions:false},member.cookie)).status,200);
 team=await call('v8/team',undefined,op.cookie);assert.equal(team.data.feed.length,0);
 const close={operationId:crypto.randomUUID(),expectedRevision:0};assert.equal((await call('v8/team/items/'+item.data.id+'/close',close,op.cookie)).status,403);
 sqlite.prepare("UPDATE v8_team_items SET state='closed',closed_at=?,revision=1 WHERE id=?").run(Date.now(),item.data.id);
 assert.equal((await call(path,part('visibility',2,false),member.cookie)).status,200);
 assert.equal((await call(path,part('join',0),op.cookie)).status,409);
 assert.equal(sqlite.prepare('SELECT count(*) n FROM v8_team_participation').get().n,1);
 assert.equal(sqlite.prepare('SELECT count(*) n FROM attempts').get().n,0);
 assert.equal(sqlite.prepare('PRAGMA foreign_key_check').all().length,0);
 }finally{sqlite.close()}
});
