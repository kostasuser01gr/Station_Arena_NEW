import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {normalizeAlias,normalizeRoster,provisionRegistry,replacePendingInvitation,suspendRegistryIdentity} from '../worker/v8-registry.mjs';
import {v8Api} from '../worker/v8-api.mjs';
import {v8Personal} from '../worker/v8-personal.mjs';
import {v8Activity} from '../worker/v8-activity.mjs';
import {privateInvitationLink} from '../worker/v8-registry.mjs';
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
  const r=(await v8Api(req,env))??(await v8Personal(req,env))??(await v8Activity(req,env))??await app.fetch(req,env);
  return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0],headers:r.headers};
 }
 return {sqlite,env,ids,roster,call};
}


test('fragment-only private link uses exact approved HTTPS origin and token',()=>{
 const code='a'.repeat(64),link=new URL(privateInvitationLink('https://station-arena.test',code));
 assert.equal(link.hash,'#invite='+code);assert.equal(link.search,'');assert.equal(link.pathname,'/');
 for(const bad of ['http://station-arena.test','https://user@station-arena.test','https://station-arena.test/?secret=x','https://station-arena.test/#x'])assert.throws(()=>privateInvitationLink(bad,code));
});
test('unified private activity history: expired, interrupted, completed, live, challenge and exact cursor',async()=>{
 const {sqlite,ids,roster,call}=await setup();try{
 const a=await call('login',{name:'Demo',invitation:roster.issued[0].code}),b=await call('login',{name:'Demo',invitation:roster.issued[1].code});
 assert.equal(a.status,200);const t=Date.now();
 for(const [id,owner,started,expires] of [['expired',ids[0],t-20000,t-10000],['complete',ids[0],t-2000,t+10000],['active',ids[0],t-1000,t+100000],['foreign',ids[1],t-1000,t+100000]])sqlite.prepare('INSERT INTO practice VALUES(?,?,?,?,?)').run(id,owner,'q0',started,expires);
 sqlite.prepare('INSERT INTO attempts(id,player_id,question_id,answer,correct,points,created) VALUES(?,?,?,?,?,?,?)').run('complete',ids[0],'q0','a',1,120,t-1500);
 const exam=crypto.randomUUID();sqlite.prepare("INSERT INTO exams VALUES(?,?,?,?,'active')").run(exam,ids[0],t-1000,t+100000);sqlite.prepare('INSERT INTO exam_items VALUES(?,?,?)').run(exam,1,'q1');
 const expiredExam=crypto.randomUUID();sqlite.prepare("INSERT INTO exams VALUES(?,?,?,?,'active')").run(expiredExam,ids[0],t-20000,t-10000);
 for(const [id,status,created] of [['old-room','active',t-7200000],['current-room','lobby',t-2000],['finished-room','finished',t-8000]]){sqlite.prepare('INSERT INTO rooms(id,host,status,created) VALUES(?,?,?,?)').run(id,ids[0],status,created);sqlite.prepare('INSERT INTO members VALUES(?,?)').run(id,ids[0]);}
 sqlite.prepare("INSERT INTO v8_team_items(id,audience,kind,title,description,target,creator_id,create_hash,created_at,state,closed_at) VALUES('team-test','test','challenge','Synthetic','',2,?, ?,?,'closed',?)").run(ids[0],'a'.repeat(64),t-5000,t-1000);
 sqlite.prepare("INSERT INTO v8_team_participation(item_id,player_id,joined_at) VALUES('team-test',?,?)").run(ids[0],t-4000);
 const rows=[];let cursor=null;do{const r=await call('v8/activity-history?limit=2'+(cursor?'&cursor='+encodeURIComponent(cursor):''),undefined,a.cookie);assert.equal(r.status,200);rows.push(...r.data.items);cursor=r.data.nextCursor}while(cursor);
 assert.equal(rows.length,9);assert.equal(new Set(rows.map(x=>x.key)).size,9);assert.equal(rows.some(x=>x.key.includes('foreign')),false);
 assert.equal(rows.find(x=>x.key==='practice:expired').state,'expired');assert.equal(rows.find(x=>x.key==='practice:complete').state,'completed');assert.equal(rows.find(x=>x.key==='practice:active').resumable,false);
 assert.equal(rows.find(x=>x.key==='exam:'+exam).resumable,true);assert.equal(rows.find(x=>x.key==='exam:'+expiredExam).state,'expired');
 assert.equal(rows.find(x=>x.key.startsWith('room:old-room')).state,'expired');assert.equal(rows.find(x=>x.key.startsWith('room:current-room')).resumable,true);assert.equal(rows.find(x=>x.kind==='collective_challenge').state,'interrupted');
 assert.equal((await call('v8/activity-history',undefined,b.cookie)).data.items.length,1);assert.equal((await call('v8/activity-history')).status,401);
 assert.equal(rows.some(x=>Object.hasOwn(x,'answer')),false);
 }finally{sqlite.close()}
});
test('individual challenge is idempotent and only completed practice counts; expiry never grants XP',async()=>{
 const {sqlite,ids,roster,call}=await setup();try{
 const a=await call('login',{name:'Demo',invitation:roster.issued[0].code});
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
