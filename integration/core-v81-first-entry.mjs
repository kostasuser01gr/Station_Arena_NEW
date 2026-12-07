// Core release shape: 19 synthetic identities, 37 unique keys, 25 independent
// simultaneous sessions/sockets. No production resource or private input.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {migrationStatements} from './v7-migrations.mjs';
import {syntheticEligibility} from './v81-synthetic-eligibility.mjs';
import {readEligibility} from '../worker/v81-eligibility.mjs';
const {raw,rows:roster,config}=await syntheticEligibility();
const keys=roster.map(x=>x.keys);
const {Miniflare,convertV4MiniflareOptions}=await import(pathToFileURL(process.env.SA_MINIFLARE_MODULE).href);
const files=['integration/v81-runtime-fixture.mjs','worker/v81-realtime.mjs','worker/v81-api.mjs','worker/v81-entry.mjs','worker/v81-eligibility.mjs','worker/v8-realtime.mjs','worker/realtime.mjs','worker/index.mjs','worker/room-lifecycle.mjs','worker/lifetime-totals.mjs','worker/v8-api.mjs','worker/v8-registry.mjs','worker/v8-personal.mjs','worker/v8-team.mjs','worker/v8-legacy.mjs','worker/v8-activity.mjs'];
const mf=new Miniflare(convertV4MiniflareOptions({modules:files.map(path=>({type:'ESModule',path:resolve(path),contents:readFileSync(path,'utf8')})),modulesRoot:resolve('.'),compatibilityDate:'2026-07-30',d1Databases:{DB:randomUUID()},d1Persist:false,bindings:{SA_V81_ELIGIBILITY:raw},durableObjects:{ROOM_EVENTS:{className:'StationArenaRoomEvents',useSQLite:true}},durableObjectsPersist:false}));
const base='http://station-arena.test',clients=[];let failure=null;
async function until(predicate,timeout=15000){const end=Date.now()+timeout;while(!predicate()){if(failure)throw failure;if(Date.now()>end)throw Error('Timed out waiting for all concurrent clients');await sleep(20)}if(failure)throw failure}
async function call(path,body,cookie,status=200){const r=await mf.dispatchFetch(base+'/api/'+path,{method:body===undefined?'GET':'POST',headers:{...(body===undefined?{}:{Origin:base,'Content-Type':'application/json'}),...(cookie?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)});const data=await r.json();assert.equal(r.status,status,path);return {data,cookie:r.headers.get('set-cookie')?.split(';')[0]}}
try{
 const db=await mf.getD1Database('DB');
 for(const name of readdirSync('migrations').filter(x=>x.endsWith('.sql')).sort())await db.batch(migrationStatements(readFileSync('migrations/'+name,'utf8')).map(x=>db.prepare(x)));
 await db.batch(Array.from({length:6},(_,i)=>db.prepare('INSERT INTO questions VALUES(?,?,?,?,?,?,?,?,?)').bind('q'+i,'synthetic',1,JSON.stringify({el:'Synthetic '+i,en:'Synthetic '+i}),JSON.stringify([{id:'a',text:{el:'A',en:'A'}},{id:'b',text:{el:'B',en:'B'}}]),'a',JSON.stringify({el:'Synthetic',en:'Synthetic'}),'SYNTHETIC',1)));
 const scalar=async(sql,...args)=>(await db.prepare(sql).bind(...args).first()).n;
 const run=async(sql,...args)=>db.prepare(sql).bind(...args).run();
 assert.equal(await scalar('SELECT COUNT(*) n FROM v8_participant_registry'),0);
 assert.equal(keys.flat().length,37);assert.equal(new Set(keys.flat()).size,37);
 const verified=await readEligibility(raw,'synthetic');
 assert.equal(verified.size,19);assert.equal(verified.keyCount,37);
 await assert.rejects(readEligibility(raw,'production'));
 const bad=structuredClone(config);bad.members[1].keys.push(bad.members[0].keys[0]);
 await assert.rejects(readEligibility(JSON.stringify(bad),'synthetic'));
 // Historical fixture, never matched by submitted name.
 await run('INSERT INTO players(id,name,token_hash) VALUES(?,?,?)','historic-v81-fixture','Historical fixture','historic-verifier');
 const oldPlayer=await db.prepare("SELECT * FROM players WHERE id='historic-v81-fixture'").first();
 const oldBank=await db.prepare('SELECT * FROM questions ORDER BY id').all();
 await call('login',{name:'Unknown Synthetic Label'},null,401);
 await call('login',{name:'Δοκιμη A'},null,401);
 assert.equal(await scalar('SELECT COUNT(*) n FROM v8_activation_budget'),0);
 await run("CREATE TRIGGER v81_synthetic_abort_session BEFORE INSERT ON sessions BEGIN SELECT RAISE(ABORT,'Synthetic late failure'); END");
 await call('login',{name:keys[0][0]},null,503);
 assert.equal(await scalar('SELECT COUNT(*) n FROM v8_participant_registry'),0);
 assert.equal(await scalar('SELECT COUNT(*) n FROM participant_provenance'),0);
 assert.equal(await scalar('SELECT COUNT(*) n FROM players'),1);
 await run('DROP TRIGGER v81_synthetic_abort_session');
 // Fixture setup only, not a production bypass: start the bounded 25-entry window fresh.
 await run('DELETE FROM v8_activation_budget');
 const logins=await Promise.all(Array.from({length:25},(_,i)=>{const j=i%19;return call('login',{name:keys[j][i<19?0:1]??keys[j][0]})}));
 assert.deepEqual(logins.map(x=>x.data.profile.id),Array.from({length:25},(_,i)=>roster[i%19].id));
 assert.equal(new Set(logins.map(x=>x.cookie)).size,25);
 assert.equal(new Set(logins.map(x=>x.data.profile.id)).size,19);
 assert.equal(await scalar('SELECT COUNT(*) n FROM players'),20);
 assert.equal(await scalar('SELECT COUNT(*) n FROM sessions'),25);
 assert.equal(await scalar('SELECT COUNT(*) n FROM v8_participant_aliases'),0);
 assert.equal(await scalar("SELECT COUNT(*) n FROM v8_participant_registry WHERE role='member'"),19);
 assert.equal(await scalar('SELECT COUNT(DISTINCT evidence_ref) n FROM v8_participant_registry'),1);
 // Exercise the remaining recognition variants over real HTTP without increasing
 // the rate limit: an existing session for the same approved ID never mints a new one.
 for(const [i,row] of roster.entries())for(const key of row.keys){
  const entered=await call('login',{name:key},logins[i].cookie);
  assert.equal(entered.data.profile.id,row.id);assert.equal(entered.cookie,undefined);
 }
 await call('login',{name:keys[1][0]},logins[0].cookie,409);
 if(await scalar('SELECT minute n FROM v8_activation_budget')===Math.floor(Date.now()/60000))await call('login',{name:keys[0][0]},null,429);
 const host=logins[0],room=(await call('rooms/create',{},host.cookie)).data.id;
 await Promise.all(logins.slice(1).map(x=>call('rooms/join',{id:room},x.cookie)));
 assert.equal(await scalar('SELECT COUNT(*) n FROM members WHERE room_id=?',room),19);
 await Promise.all(logins.map(async x=>{const r=await mf.dispatchFetch(base+'/api/rooms/'+room+'/events',{headers:{Origin:base,Upgrade:'websocket',Cookie:x.cookie}});assert.equal(r.status,101);const socket=r.webSocket;assert.ok(socket);const c={socket,cookie:x.cookie,ready:false,closed:false,revision:0};clients.push(c);socket.addEventListener('close',()=>{c.closed=true});socket.addEventListener('message',e=>{try{const f=JSON.parse(e.data);assert.equal(f.room,room);if(f.kind==='snapshot'){assert.equal(f.snapshot.players.length,19);c.ready=true;c.revision=Math.max(c.revision,f.revision)}else{assert.equal(f.kind,'events');for(const event of f.events){assert.equal(Object.hasOwn(event,'answer'),false);assert.equal(Object.hasOwn(event,'points'),false);c.revision=Math.max(c.revision,event.revision)}}}catch(e){failure=e}});socket.accept()}));
 await until(()=>clients.length===25&&clients.every(c=>c.ready&&!c.closed));
 await call('rooms/'+room+'/advance',{round:0},host.cookie);
 const views=await Promise.all(clients.map(c=>call('rooms/'+room,undefined,c.cookie)));assert.ok(views.every(v=>v.data.round===1&&v.data.players.length===19));
 await Promise.all(clients.map(c=>call('rooms/'+room+'/answer',{round:1,option:'a'},c.cookie)));
 assert.equal(await scalar('SELECT COUNT(*) n FROM attempts WHERE room_id=? AND round=1',room),19);
 assert.equal(await scalar('SELECT COUNT(DISTINCT player_id) n FROM attempts WHERE room_id=? AND round=1',room),19);
 const latest=await db.prepare('SELECT MAX(revision) n FROM room_events WHERE room_id=?').bind(room).first();
 await until(()=>clients.every(c=>!c.closed&&c.revision>=latest.n));
 const finalViews=await Promise.all(clients.map(c=>call('rooms/'+room,undefined,c.cookie)));assert.ok(finalViews.every(v=>v.data.players.every(p=>p.answered)));
 // A practice result submitted from one browser is in the other alias session's history.
 const completed=await call('practice/new',{operationId:randomUUID(),category:null,review:false,spaced:false},host.cookie);
 await call('practice/answer',{id:completed.data.id,option:'a'},host.cookie);
 const alternate=await call('v8/history',undefined,logins[19].cookie);
 const unrelated=await call('v8/history',undefined,logins[1].cookie);
 assert.ok(alternate.data.items.some(x=>x.mode==='practice'));
 assert.ok(!unrelated.data.items.some(x=>x.mode==='practice'));
 const item=randomUUID().replace(/-/g,'');
 await run("INSERT INTO v8_team_items(id,audience,kind,title,description,target,creator_id,create_hash,created_at) VALUES(?,'test','goal','Hosted synthetic goal','Synthetic only',2,?,?,?)",item,host.data.profile.id,'a'.repeat(64),Date.now());
 const itemPath='v8/team/items/'+item+'/participation';
 await call(itemPath,{operationId:randomUUID(),action:'join',expectedRevision:0,share:false},host.cookie);
 await call(itemPath,{operationId:randomUUID(),action:'complete',expectedRevision:1,share:false},host.cookie);
 assert.equal((await call('v8/team',undefined,logins[1].cookie)).data.items[0].completed,1);
 await call('v8/team/items',{operationId:randomUUID(),kind:'announcement',title:'Synthetic forbidden',description:'',target:0},host.cookie,403);
 assert.equal(await scalar('SELECT COUNT(*) n FROM v8_activation_invitations'),0);
 assert.equal(await scalar("SELECT COUNT(*) n FROM v8_participant_registry WHERE role<>'member'"),0);
 assert.equal(await scalar('SELECT COUNT(*) n FROM v8_participant_registry'),19);
 assert.equal((await db.prepare('PRAGMA foreign_key_check').all()).results.length,0);
 assert.deepEqual(await db.prepare("SELECT * FROM players WHERE id='historic-v81-fixture'").first(),oldPlayer);
 assert.deepEqual((await db.prepare('SELECT * FROM questions ORDER BY id').all()).results,oldBank.results);
 console.log(JSON.stringify({result:'PASS',scenario:'v81-lazy-19-identities-25-concurrent-clients',allKeysAccepted:37,lateRollback:true,persistedHistoryAcrossAliases:true,collaboration:true,historicalFixtureUnchanged:true,synthetic:true,production:false,profiles:19,recognitionKeys:37,collisions:0,independentSessions:25,simultaneousSockets:25,uniqueRoomMembers:19,concurrentAnswerRequests:25,uniqueAnswers:19,duplicateScores:0,allClientsConverged:true,participantAdminDenied:true,invitations:0}));
}finally{for(const c of clients){try{c.socket.close(1000,'Test complete')}catch{}}await mf.dispose()}
