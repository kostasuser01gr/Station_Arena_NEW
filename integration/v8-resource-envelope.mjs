import {migrationStatements} from './v7-migrations.mjs';
// Actual production transport, using workerd and isolated synthetic D1 fixtures.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {provisionRegistry} from '../worker/v8-registry.mjs';
import {hash} from '../worker/index.mjs';
import {readFileSync,readdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
const {Miniflare,convertV4MiniflareOptions}=await import(pathToFileURL(process.env.SA_MINIFLARE_MODULE).href);
const files=['integration/v8-runtime-fixture.mjs','worker/v8-realtime.mjs','worker/realtime.mjs','worker/index.mjs','worker/room-lifecycle.mjs','worker/lifetime-totals.mjs','worker/v8-api.mjs','worker/v8-registry.mjs','worker/v8-personal.mjs','worker/v8-team.mjs','worker/v8-legacy.mjs','worker/v8-activity.mjs'];
const mf=new Miniflare(convertV4MiniflareOptions({modules:files.map(path=>({type:'ESModule',path:resolve(path),contents:readFileSync(path,'utf8')})),modulesRoot:resolve('.'),compatibilityDate:'2026-07-30',d1Databases:{DB:randomUUID()},d1Persist:false,durableObjects:{ROOM_EVENTS:{className:'StationArenaRoomEvents',useSQLite:true}},durableObjectsPersist:false}));
const base='http://station-arena.test',clients=[],stats={http:0,gets:0,posts:0,upgrades:0,frames:0,events:0,statements:0,read:0,written:0,metaComplete:true},N=25;
let measure=false,roomId,failure=null;const phases=[];let last={http:0,gets:0,posts:0,upgrades:0,read:0,written:0,statements:0};let maxGatewayStatements=0,maxGatewayRead=0,maxGatewayWrite=0;const metrics={migration:{read:0,written:0,statements:0},provision:{read:0,written:0,statements:0}};
function phase(name){const delta={name};for(const k of Object.keys(last)){delta[k]=stats[k]-last[k];last[k]=stats[k]}phases.push(delta);}
function capture(k,r){const m=r?.meta;assert.ok(Number.isFinite(m?.rows_read)&&Number.isFinite(m?.rows_written),'Incomplete direct D1 measurement');metrics[k].read+=m.rows_read;metrics[k].written+=m.rows_written;metrics[k].statements++;return r;}
function meteredDb(db,k){function wrap(s){return {raw:s,bind:(...args)=>wrap(s.bind(...args)),all:async()=>capture(k,await s.all()),first:async()=>((capture(k,await s.all())).results??[])[0]??null,run:async()=>capture(k,await s.run())}}return {prepare:sql=>wrap(db.prepare(sql)),batch:async stmts=>(await db.batch(stmts.map(s=>s.raw))).map(r=>capture(k,r))}}
async function until(test,timeout=15000){const end=Date.now()+timeout;while(!test()){if(failure)throw failure;if(Date.now()>end)throw Error('Timed out waiting for authoritative state');await sleep(20)}}
function observe(r){if(!measure)return;stats.statements+=Number(r.headers.get('x-test-d1-statements')??0);if(!r.headers.has('x-test-d1-read')||!r.headers.has('x-test-d1-written'))stats.metaComplete=false;else{stats.read+=Number(r.headers.get('x-test-d1-read'));stats.written+=Number(r.headers.get('x-test-d1-written'));maxGatewayStatements=Math.max(maxGatewayStatements,Number(r.headers.get('x-test-d1-statements')??0));maxGatewayRead=Math.max(maxGatewayRead,Number(r.headers.get('x-test-d1-read')));maxGatewayWrite=Math.max(maxGatewayWrite,Number(r.headers.get('x-test-d1-written')))}}
async function call(path,body,cookie,status=200){
 if(measure){stats.http++;stats[body===undefined?'gets':'posts']++}
 const r=await mf.dispatchFetch(base+'/api/'+path,{method:body===undefined?'GET':'POST',headers:{...(body===undefined?{}:{Origin:base,'Content-Type':'application/json'}),...(cookie?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)});
 observe(r);const data=await r.json();assert.equal(r.status,status,JSON.stringify(data));return {data,cookie:r.headers.get('set-cookie')?.split(';')[0]}
}
const control=async(id,action)=>(await mf.dispatchFetch(base+'/__synthetic/'+id+'/'+action)).json();
function publicOnly(question){if(question)for(const key of ['answer','correctOptionId','correctOptionIds','explanation','source'])assert.equal(Object.hasOwn(question,key),false)}
function apply(c,view){assert.equal(view.id,c.room);assert.equal(view.realtime,true);assert.ok(Number.isSafeInteger(view.revision));publicOnly(view.question);if(!c.view||view.revision>=c.view.revision)c.view=view}
async function refresh(c){apply(c,(await call('rooms/'+c.room,undefined,c.cookie)).data)}
async function connect(c){
 if(measure){stats.http++;stats.upgrades++}
 const r=await mf.dispatchFetch(base+'/api/rooms/'+c.room+'/events',{headers:{Origin:base,Upgrade:'websocket',Cookie:c.cookie}});
 assert.equal(r.status,101);observe(r);const ws=r.webSocket;assert.ok(ws);
 c.socket=ws;c.ready=false;c.closed=false;c.chain=Promise.resolve();
 ws.addEventListener('close',()=>{if(c.socket===ws)c.closed=true});
 ws.addEventListener('message',e=>{
  if(measure)stats.frames++;
  c.chain=c.chain.then(async()=>{
   if(c.socket!==ws)return;
   const f=JSON.parse(e.data);assert.equal(f.version,1);assert.equal(f.room,c.room);
   if(f.kind==='snapshot'){assert.equal(f.revision,f.snapshot.revision);apply(c,f.snapshot);c.ready=true;return}
   assert.equal(f.kind,'events');assert.ok(Array.isArray(f.events)&&f.events.length);
   if(measure)stats.events+=f.events.length;
   for(const event of f.events){
    assert.equal(Object.hasOwn(event,'answer'),false);assert.equal(Object.hasOwn(event,'points'),false);
    if(event.revision<=c.view.revision)continue;
    if(event.revision!==c.view.revision+1||event.kind==='round'){await refresh(c);assert.ok(c.view.revision>=event.revision);continue}
    if(event.kind==='answered'){assert.equal(event.round,c.view.round);c.view={...c.view,revision:event.revision,players:c.view.players.map(p=>p.id===event.playerId?{...p,answered:1}:p)}}
    else if(event.kind==='membership'){assert.equal(c.view.status,'lobby');c.view={...c.view,revision:event.revision,players:[...c.view.players,{id:event.playerId,name:event.playerName,points:0,answered:0}]}}
    else throw Error('Unknown event');
   }
  }).catch(e=>{failure=e});
 });
 ws.accept();await until(()=>c.ready);return c
}
try{
 const db=await mf.getD1Database('DB');

 const migrationNames=readdirSync('migrations').filter(x=>x.endsWith('.sql')).sort();
 const batches=async statements=>{for(let i=0;i<statements.length;i+=75)await db.batch(statements.slice(i,i+75))};
 for(const name of migrationNames.filter(n=>Number(n.slice(0,4))<8))await db.batch(migrationStatements(readFileSync('migrations/'+name,'utf8')).map(x=>db.prepare(x)));
 const historical=Array.from({length:198},()=>randomUUID()),seedTime=Date.now()-7200000;
 const legacySecret=randomUUID().replace(/-/g,'')+randomUUID().replace(/-/g,'');
 // Size-matched synthetic bank; no actual educational content or employee data.
 await batches(Array.from({length:202},(_,i)=>db.prepare('INSERT INTO questions VALUES(?,?,?,?,?,?,?,?,?)').bind('q'+i,'synthetic-'+(i%12),1,JSON.stringify({el:'Synthetic '+i,en:'Synthetic '+i}),JSON.stringify(Array.from({length:i<33?4:3},(_,j)=>({id:String.fromCharCode(97+j),text:{el:'Option',en:'Option'}}))),'a',JSON.stringify({el:'Synthetic',en:'Synthetic'}),'SYNTHETIC',i<196?1:0)));
 await batches(await Promise.all(historical.map(async (id,i)=>db.prepare('INSERT INTO players(id,name,token_hash) VALUES(?,?,?)').bind(id,'Synthetic historical',await hash(id)))));
 await batches(historical.slice(0,27).map(id=>db.prepare("INSERT INTO participant_provenance VALUES(?,'test','synthetic-envelope',?)").bind(id,seedTime)));
 await batches(Array.from({length:571},(_,i)=>db.prepare('INSERT INTO attempts(id,player_id,question_id,answer,correct,points,created) VALUES(?,?,?,?,?,?,?)').bind('synthetic-'+i,historical[i<100?0:1+(i-100)%197],'q'+(i%196),'a',1,120,seedTime+i)));
 await batches(Array.from({length:14},(_,i)=>db.prepare("INSERT INTO rooms(id,host,status,created) VALUES(?,?,'finished',?)").bind(('0'.repeat(23)+i.toString(16)).slice(-24),historical[i],seedTime+i)));
 for(const name of migrationNames.filter(n=>Number(n.slice(0,4))>=8)){
  const results=await db.batch(migrationStatements(readFileSync('migrations/'+name,'utf8')).map(x=>db.prepare(x)));
  for(const r of results)capture('migration',r);
 }
 const schema=await db.prepare("SELECT count(*) n FROM sqlite_master WHERE name LIKE 'v8_%'").first();assert.ok(schema.n>=15);
 assert.equal((await db.prepare('PRAGMA foreign_key_check').all()).results.length,0);
 measure=true;
 const roster=Array.from({length:N},(_,i)=>({registryId:randomUUID(),displayName:'Synthetic',aliases:['Δοκιμή'],role:i===0?'operator':'member',classification:'test',evidenceRef:'synthetic-fixture-only'}));
 const issued=[];for(let i=0;i<N;i+=10)issued.push(...(await provisionRegistry(meteredDb(db,'provision'),roster.slice(i,i+10))).issued);
 const logins=await Promise.all(issued.map(x=>call('login',{name:'Δοκιμή',invitation:x.code})));
 assert.equal(new Set(logins.map(x=>x.data.profile?.id??x.data.player?.id??x.cookie)).size,N);phase('activation');
 const pref=i=>({operationId:randomUUID(),expectedRevision:0,locale:'el',theme:'dark',dailyGoal:5+i,avatar:'mint',shareContributions:false});
 await Promise.all(logins.map((x,i)=>call('v8/preferences',pref(i),x.cookie)));await Promise.all(logins.map(x=>call('v8/preferences',undefined,x.cookie)));phase('preferences');
 const recoveries=await Promise.all(logins.map(x=>call('recovery/issue',{},x.cookie)));const restored=await Promise.all(recoveries.map(x=>call('recovery/exchange',{code:x.data.code})));assert.equal(new Set(restored.map(x=>x.data.profile.id)).size,N);phase('cross-device-recovery');
 // Synthetic time advancement, excluded from production envelope.
 await db.prepare('UPDATE sessions SET expires=?').bind(Date.now()+3600000).run();
 await Promise.all(restored.map(x=>call('me',undefined,x.cookie)));phase('session-renewal');
 const teamItem=(await call('v8/team/items',{operationId:randomUUID(),kind:'challenge',title:'Synthetic mixed workload',description:'Synthetic only',target:N},logins[0].cookie)).data.id;
 const teamPath='v8/team/items/'+teamItem+'/participation';
 await call('v8/team/items',{operationId:randomUUID(),kind:'announcement',title:'Synthetic announcement',description:'Synthetic only',target:0},logins[0].cookie);
 await call('v8/team/items',{operationId:randomUUID(),kind:'goal',title:'Synthetic goal',description:'Synthetic only',target:5},logins[0].cookie);
 await call('v8/team/items',{operationId:randomUUID(),kind:'activity',title:'Synthetic activity',description:'Synthetic only',target:5},logins[0].cookie);
 await Promise.all(logins.map(x=>call(teamPath,{operationId:randomUUID(),action:'join',expectedRevision:0,share:false},x.cookie)));await Promise.all(logins.map(x=>call('v8/team',undefined,x.cookie)));phase('team-directory-objectives-announcements-joins');
 const host=logins[0];roomId=(await call('rooms/create',{},host.cookie)).data.id;
 for(const login of logins.slice(0,N))clients.push({cookie:login.cookie,room:roomId,view:null});
 // Confirm lobby membership deltas on the actual transport before measurement.
 await connect(clients[0]);await Promise.all(clients.slice(1).map(c=>call('rooms/join',{id:roomId},c.cookie)));
 await until(()=>clients[0].view.players.length===25);
 const missing=await mf.dispatchFetch(base+'/api/rooms/'+'0'.repeat(24)+'/events',{headers:{Origin:base,Upgrade:'websocket',Cookie:host.cookie}});stats.http++;stats.upgrades++;observe(missing);assert.equal(missing.status,404);
 const unauthenticated=await mf.dispatchFetch(base+'/api/rooms/'+roomId+'/events',{headers:{Origin:base,Upgrade:'websocket'}});stats.http++;stats.upgrades++;observe(unauthenticated);assert.equal(unauthenticated.status,401);
 await call('rooms/join',{id:'0'.repeat(24)},host.cookie,404);
 const foreign=await mf.dispatchFetch(base+'/api/rooms/'+roomId+'/events',{headers:{Origin:'http://untrusted.test',Upgrade:'websocket',Cookie:host.cookie}});stats.http++;stats.upgrades++;observe(foreign);assert.equal(foreign.status,403);
 await Promise.all(clients.slice(1).map(connect));
 const initial=await control(roomId,'metrics');assert.equal(initial.joinBatches,24);assert.ok(initial.peakJoinBatches>=2,'Independent joins were serialized behind broadcasts');assert.ok(initial.peakSnapshotReads>=2,'Independent websocket snapshot reads were serialized');const start=Date.now();measure=true;
 const roundLatencies=[],answerLatencies=[],ackLatencies=[];
 for(let round=1;round<=5;round++){
  let t=Date.now();await call('rooms/'+roomId+'/advance',{round:round-1},host.cookie);
  await until(()=>clients.every(c=>c.view?.round===round));roundLatencies.push(Date.now()-t);
  // Normal event delivery has no five-second polling or artificial batching.
  if(round===2)await Promise.all(clients.map(c=>call('v8/team',undefined,c.cookie)));
  if(round===3){await Promise.all(clients.map(c=>call(teamPath,{operationId:randomUUID(),action:'complete',expectedRevision:1,share:false},c.cookie)));clients[4].socket.close(1000,'Synthetic reconnect');await until(()=>clients[4].closed);await connect(clients[4]);}
  t=Date.now();await Promise.all(clients.map(async c=>{const started=performance.now();await call('rooms/'+roomId+'/answer',{round,option:'a'},c.cookie);ackLatencies.push(performance.now()-started)}));
  await call('rooms/'+roomId+'/answer',{round,option:'a'},host.cookie);
  await until(()=>clients.every(c=>c.view?.round===round&&c.view.players.every(p=>p.answered)));answerLatencies.push(Date.now()-t);
  assert.equal((await db.prepare('SELECT COUNT(*) n FROM attempts WHERE room_id=? AND round=?').bind(roomId,round).first()).n,25);
 }

 await call('rooms/'+roomId+'/advance',{round:5},host.cookie);
 await until(()=>clients.every(c=>c.view.status==='finished'));
 assert.ok(clients.every(c=>c.view.players.every(p=>p.points===600)));
 const final=await control(roomId,'metrics');phase('multiplayer-and-concurrent-collaboration');
 const team=(await call('v8/team',undefined,host.cookie)).data;
 assert.equal(team.scope,'test');assert.equal(team.directory.length,25);assert.equal(team.items.find(x=>x.id===teamItem).completed,25);assert.equal(team.feed.length,0);assert.equal(team.analytics.suppressed,false);
 assert.equal(team.analytics.contributors,25);
 const results=await Promise.all(clients.map(c=>call('v8/history',undefined,c.cookie)));
 assert.ok(results.every(x=>x.data.items.length===5&&x.data.items.every(y=>!Object.hasOwn(y,'answer'))));
 const op={operationId:randomUUID(),category:null,review:false,spaced:false};
 const practice=await Promise.all(clients.map(c=>call('practice/new',op,c.cookie)));
 const repeated=await call('practice/new',op,host.cookie);assert.equal(repeated.data.id,practice[0].data.id);
 await Promise.all(clients.map((c,i)=>call('practice/answer',{id:practice[i].data.id,option:'a'},c.cookie)));
 assert.equal((await db.prepare('SELECT COUNT(*) n FROM attempts').first()).n,721);phase('history-practice-and-post-room-analytics');
 console.log(JSON.stringify({result:'PASS',scenario:'v8-envelope-mixed-workspace',participants:25,teamCompletions:25,historyPerParticipant:5,privateNamedFeed:0,practiceCompletions:25,newAttempts:150,reconnect:true,production:false}));
 assert.ok(final.peakAnswerBatches>=2,'Independent authoritative D1 answer batches were serialized behind broadcasts');
 assert.ok(final.answerBatches-initial.answerBatches>=125);
 const journal=await db.prepare('SELECT revision,operation FROM room_events WHERE room_id=? ORDER BY revision').bind(roomId).all();
 assert.equal(journal.results.length,156);assert.deepEqual(journal.results.map(e=>e.revision),Array.from({length:156},(_,i)=>i+1));assert.equal(new Set(journal.results.map(e=>e.operation)).size,156);
 assert.equal((await db.prepare('SELECT COUNT(*) n FROM attempts WHERE room_id=?').bind(roomId).first()).n,125);

 await Promise.all(logins.map(x=>call('v8/individual-challenge/start',{operationId:randomUUID(),target:1},x.cookie)));
 const second=await Promise.all(logins.map(x=>call('practice/new',{operationId:randomUUID()},x.cookie)));
 await Promise.all(logins.map((x,i)=>call('practice/answer',{id:second[i].data.id,option:'a'},x.cookie)));
 const archives=await Promise.all(logins.map(x=>call('v8/activity-history?limit=50',undefined,x.cookie)));
 assert.ok(archives.every(x=>x.data.items.some(y=>y.kind==='individual_challenge'&&y.state==='completed')&&x.data.items.some(y=>y.kind==='collective_challenge'&&y.state==='completed')));
 phase('individual-challenges-and-activity-history');
 const exams=await Promise.all(logins.map(x=>call('exams/start',{},x.cookie)));
 await Promise.all(logins.map((x,i)=>call('exams/'+exams[i].data.id+'/answer',{position:1,option:'a'},x.cookie)));
 const resumed=await Promise.all(logins.map(x=>call('resume',undefined,x.cookie)));
 assert.ok(resumed.every((x,i)=>x.data.examId===exams[i].data.id));phase('interrupted-examination-and-resume');
 // Full private legacy proof path against a synthetic archive containing 100 prior attempts.
 await db.prepare('INSERT INTO sessions VALUES(?,?,?)').bind(await hash(legacySecret),historical[0],Date.now()+3600000).run();
 const oldCookie='__Host-sa_new_session='+legacySecret;
 const legacyCode=(await call('recovery/issue',{},oldCookie)).data.code;await call('logout',{},oldCookie);
 await call('v8/legacy/link',{operationId:randomUUID(),code:legacyCode,confirm:true},host.cookie);
 const linked=(await call('me',undefined,host.cookie)).data;assert.ok(linked.totals.attempts>=107);
 let cursor=null,seen=0;do{const page=(await call('v8/history?limit=50'+(cursor?'&cursor='+encodeURIComponent(cursor):''),undefined,host.cookie)).data;seen+=page.items.length;cursor=page.nextCursor}while(cursor);
 assert.equal(seen,linked.totals.attempts);await call('v8/activity-history?limit=50',undefined,host.cookie);
 phase('legacy-proof-linked-profile-and-paginated-history');
 await call('v8/team/items/'+teamItem+'/close',{operationId:randomUUID(),expectedRevision:0},host.cookie);
 await Promise.all(restored.map(x=>call('logout',{},x.cookie)));
 await Promise.all(logins.map(x=>call('logout',{},x.cookie)));phase('closure-and-session-teardown');
 assert.equal((await db.prepare('PRAGMA foreign_key_check').all()).results.length,0);
 assert.ok(stats.metaComplete&&initial.complete&&final.complete&&initial.generation===final.generation);
 const totals={gateway:{requests:stats.http,gets:stats.gets,posts:stats.posts,upgrades:stats.upgrades,read:stats.read,written:stats.written,statements:stats.statements,maxGatewayStatements,maxGatewayRead,maxGatewayWrite},doD1:{read:final.read,written:final.written,statements:final.statements,publicationFlushes:final.publicationFlushes,qualification:'Metered D1 calls within one stable DO generation; not DO SQLite storage or billable duration'},direct:metrics};
 console.log(JSON.stringify({result:'PASS',scenario:'v8-full-resource-envelope',participants:25,bank:{enabled:196,options:621,categories:12},historicalSynthetic:{profiles:198,attempts:571,rooms:14},phases,totals,totalD1Read:stats.read+final.read+metrics.migration.read+metrics.provision.read,totalD1Written:stats.written+final.written+metrics.migration.written+metrics.provision.written,totalD1Statements:stats.statements+final.statements+metrics.migration.statements+metrics.provision.statements,actualProvider:false,qualification:'Isolated Workerd metadata. Includes all measured gateway phases, direct migrations and provisioning, and stable DO D1 meter; synthetic seeding, clock manipulation, diagnostic readback and browser static traffic excluded. Not actual billing or CPU/duration measurement.'}));
}finally{for(const c of clients){try{c.socket?.close(1000,'Test complete')}catch{}}await mf.dispose()}
