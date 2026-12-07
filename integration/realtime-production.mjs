import {migrationStatements} from './v7-migrations.mjs';
// Actual production transport, using workerd and isolated synthetic D1 fixtures.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
const {Miniflare,convertV4MiniflareOptions}=await import(pathToFileURL(process.env.SA_MINIFLARE_MODULE).href);
const files=['integration/realtime-production-fixture.mjs','worker/realtime.mjs','worker/index.mjs','worker/room-lifecycle.mjs','worker/lifetime-totals.mjs'];
const mf=new Miniflare(convertV4MiniflareOptions({modules:files.map(path=>({type:'ESModule',path:resolve(path),contents:readFileSync(path,'utf8')})),modulesRoot:resolve('.'),compatibilityDate:'2026-07-30',d1Databases:{DB:randomUUID()},d1Persist:false,durableObjects:{ROOM_EVENTS:{className:'StationArenaRoomEvents',useSQLite:true}},durableObjectsPersist:false}));
const base='http://station-arena.test',clients=[],stats={http:0,gets:0,posts:0,upgrades:0,frames:0,events:0,statements:0,read:0,written:0,metaComplete:true},N=25;
let measure=false,roomId,failure=null;
async function until(test,timeout=15000){const end=Date.now()+timeout;while(!test()){if(failure)throw failure;if(Date.now()>end)throw Error('Timed out waiting for authoritative state');await sleep(20)}}
function observe(r){if(!measure)return;stats.statements+=Number(r.headers.get('x-test-d1-statements')??0);if(!r.headers.has('x-test-d1-read')||!r.headers.has('x-test-d1-written'))stats.metaComplete=false;else{stats.read+=Number(r.headers.get('x-test-d1-read'));stats.written+=Number(r.headers.get('x-test-d1-written'))}}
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
 for(const name of readdirSync('migrations').filter(x=>x.endsWith('.sql')).sort()){
  const sql=readFileSync('migrations/'+name,'utf8');
  await db.batch(migrationStatements(sql).map(x=>db.prepare(x)))
 }
 await db.batch(Array.from({length:6},(_,i)=>db.prepare('INSERT INTO questions VALUES(?,?,?,?,?,?,?,?,?)').bind('q'+i,'synthetic',1,JSON.stringify({el:'Synthetic '+i,en:'Synthetic '+i}),JSON.stringify([{id:'a',text:{el:'A',en:'A'}},{id:'b',text:{el:'B',en:'B'}}]),'a',JSON.stringify({el:'Synthetic',en:'Synthetic'}),'SYNTHETIC',1)));
 const logins=await Promise.all(Array.from({length:N+2},(_,i)=>call('login',{name:'Synthetic '+i})));
 const host=logins[0];roomId=(await call('rooms/create',{},host.cookie)).data.id;
 for(const login of logins.slice(0,N))clients.push({cookie:login.cookie,room:roomId,view:null});
 // Confirm lobby membership deltas on the actual transport before measurement.
 await connect(clients[0]);await Promise.all(clients.slice(1).map(c=>call('rooms/join',{id:roomId},c.cookie)));
 await until(()=>clients[0].view.players.length===25);
 const missing=await mf.dispatchFetch(base+'/api/rooms/'+'0'.repeat(24)+'/events',{headers:{Origin:base,Upgrade:'websocket',Cookie:host.cookie}});assert.equal(missing.status,404);
 const unauthenticated=await mf.dispatchFetch(base+'/api/rooms/'+roomId+'/events',{headers:{Origin:base,Upgrade:'websocket'}});assert.equal(unauthenticated.status,401);
 await call('rooms/join',{id:'0'.repeat(24)},host.cookie,404);
 const denied=await mf.dispatchFetch(base+'/api/rooms/'+roomId+'/events',{headers:{Origin:base,Upgrade:'websocket',Cookie:logins[N].cookie}});assert.equal(denied.status,404);
 const foreign=await mf.dispatchFetch(base+'/api/rooms/'+roomId+'/events',{headers:{Origin:'http://untrusted.test',Upgrade:'websocket',Cookie:host.cookie}});assert.equal(foreign.status,403);
 await Promise.all(clients.slice(1).map(connect));
 const initial=await control(roomId,'metrics');assert.equal(initial.joinBatches,24);assert.ok(initial.peakJoinBatches>=2,'Independent joins were serialized behind broadcasts');assert.ok(initial.peakSnapshotReads>=2,'Independent websocket snapshot reads were serialized');const start=Date.now();measure=true;
 const roundLatencies=[],answerLatencies=[],ackLatencies=[];
 for(let round=1;round<=5;round++){
  let t=Date.now();await call('rooms/'+roomId+'/advance',{round:round-1},host.cookie);
  await until(()=>clients.every(c=>c.view?.round===round));roundLatencies.push(Date.now()-t);
  // Normal event delivery has no five-second polling or artificial batching.
  await sleep(5200);
  t=Date.now();await Promise.all(clients.map(async c=>{const started=performance.now();await call('rooms/'+roomId+'/answer',{round,option:'a'},c.cookie);ackLatencies.push(performance.now()-started)}));
  await call('rooms/'+roomId+'/answer',{round,option:'a'},host.cookie);
  await until(()=>clients.every(c=>c.view?.round===round&&c.view.players.every(p=>p.answered)));answerLatencies.push(Date.now()-t);
  assert.equal((await db.prepare('SELECT COUNT(*) n FROM attempts WHERE room_id=? AND round=?').bind(roomId,round).first()).n,25);
  await sleep(5200);
 }
 await call('rooms/'+roomId+'/advance',{round:5},host.cookie);
 await until(()=>clients.every(c=>c.view.status==='finished'));
 assert.ok(clients.every(c=>c.view.players.every(p=>p.points===600)));
 const final=await control(roomId,'metrics');measure=false;
 assert.ok(final.peakAnswerBatches>=2,'Independent authoritative D1 answer batches were serialized behind broadcasts');
 assert.ok(final.answerBatches-initial.answerBatches>=125);
 const journal=await db.prepare('SELECT revision,operation FROM room_events WHERE room_id=? ORDER BY revision').bind(roomId).all();
 assert.equal(journal.results.length,156);assert.deepEqual(journal.results.map(e=>e.revision),Array.from({length:156},(_,i)=>i+1));assert.equal(new Set(journal.results.map(e=>e.operation)).size,156);
 assert.equal((await db.prepare('SELECT COUNT(*) n FROM attempts WHERE room_id=?').bind(roomId).first()).n,125);
 const percentile=(xs,p)=>[...xs].sort((a,b)=>a-b)[Math.max(0,Math.ceil(xs.length*p)-1)];
 const comparable=initial.generation===final.generation&&initial.complete&&final.complete&&stats.metaComplete;
 console.log(JSON.stringify({result:'PASS',scenario:'production-realtime-integrated',clients:N,rounds:5,elapsedMs:Date.now()-start,requests:stats.http,gets:stats.gets,posts:stats.posts,upgrades:stats.upgrades,frames:stats.frames,logicalEvents:stats.events,uniqueAnswers:125,journalRevisions:156,pointsPerPlayer:600,roundSyncMaxMs:Math.max(...roundLatencies),answerSyncMaxMs:Math.max(...answerLatencies),ackLatencyMs:{n:ackLatencies.length,p50:percentile(ackLatencies,.5),p95:percentile(ackLatencies,.95),p99:percentile(ackLatencies,.99),max:Math.max(...ackLatencies)},roundSyncP95Ms:percentile(roundLatencies,.95),answerSyncP95Ms:percentile(answerLatencies,.95),d1RowsRead:comparable?stats.read+final.read-initial.read:null,d1RowsWritten:comparable?stats.written+final.written-initial.written:null,d1Statements:comparable?stats.statements+final.statements-initial.statements:null,meterGenerationStable:comparable,syntheticRemoteAnswerDelayMs:35,peakConcurrentUpgradeSnapshotReads:initial.peakSnapshotReads,peakConcurrentJoinBatches:initial.peakJoinBatches,peakConcurrentAnswerBatches:final.peakAnswerBatches,answerBatches:final.answerBatches-initial.answerBatches,publicationFlushes:final.publicationFlushes-initial.publicationFlushes,production:false}));
 // Separate synthetic room: forced publication failure cannot erase accepted D1 operations.
 const second=(await call('rooms/create',{},logins[N].cookie)).data.id;
 const a={cookie:logins[N].cookie,room:second,view:null},b={cookie:logins[N+1].cookie,room:second,view:null};clients.push(a,b);
 await call('rooms/join',{id:second},b.cookie);await connect(a);await connect(b);
 await call('rooms/'+second+'/advance',{round:0},a.cookie);await until(()=>a.view.round===1&&b.view.round===1);
 // Block the test-only publication drain while D1 commits an authoritative answer.
 assert.equal(await control(second,'pause'),true);
 try{
  const acknowledgement=await Promise.race([call('rooms/'+second+'/answer',{round:1,option:'a'},a.cookie),sleep(2000).then(()=>{throw Error('Committed acknowledgement blocked on publication')})]);
  assert.equal(acknowledgement.data.accepted,true);
  assert.equal((await db.prepare('SELECT COUNT(*) n FROM attempts WHERE room_id=?').bind(second).first()).n,1);
 }finally{await control(second,'release')}
 await until(()=>a.view.players.filter(p=>p.answered).length===1&&b.view.players.filter(p=>p.answered).length===1);
 // The second participant now commits during a forced publication failure.
 assert.equal(await control(second,'fail'),true);
 await call('rooms/'+second+'/answer',{round:1,option:'a'},b.cookie);
 await until(()=>a.closed&&b.closed);
 assert.equal((await db.prepare('SELECT COUNT(*) n FROM attempts WHERE room_id=?').bind(second).first()).n,2);
 await connect(a);await connect(b);assert.equal(a.view.players.filter(p=>p.answered).length,2);assert.equal(b.view.players.filter(p=>p.answered).length,2);
 await call('rooms/'+second+'/answer',{round:1,option:'a'},a.cookie);
 assert.equal((await db.prepare('SELECT COUNT(*) n FROM attempts WHERE room_id=?').bind(second).first()).n,2);
 // Revocation through the real logout route; no event or history leaks to the revoked socket.
 await call('logout',{},b.cookie);await until(()=>b.closed);
 await call('rooms/'+second,undefined,b.cookie,401);
 const expired=await mf.dispatchFetch(base+'/api/rooms/'+second+'/events',{headers:{Origin:base,Upgrade:'websocket',Cookie:b.cookie}});assert.equal(expired.status,401);
 // Direct database revocation, independent of the proactive logout RPC, must also be enforced.
 const d=await call('login',{name:'SyntheticRoomHost'});
 const c={cookie:(await call('login',{name:'SyntheticRevocation'})).cookie,room:(await call('rooms/create',{},d.cookie)).data.id,view:null};clients.push(c);
 await call('rooms/join',{id:c.room},c.cookie);await connect(c);
 const cId=(await call('me',undefined,c.cookie)).data.profile.id;
 await db.prepare('UPDATE players SET active=0 WHERE id=?').bind(cId).run();
 await call('rooms/'+c.room+'/advance',{round:0},d.cookie);
 await until(()=>c.closed);await call('rooms/'+c.room,undefined,c.cookie,401);
 // Active membership isolation across rooms and no participant-generated messages.
 const oldRevision=clients[0].view.revision;
 assert.equal(oldRevision,156);a.socket.send(JSON.stringify({kind:'answer',points:999}));
 await until(()=>a.closed);
 assert.equal((await db.prepare('SELECT COUNT(*) n FROM attempts WHERE room_id=?').bind(second).first()).n,2);
 console.log(JSON.stringify({result:'PASS',scenario:'production-realtime-recovery',committedAcknowledgementBeforePublication:'PASS',publicationFailure:'accepted operation persisted; reconnect snapshot recovered',duplicateScoring:false,logoutRevocation:'PASS',directDatabaseRevocation:'PASS',missingRoom:'DENIED',unauthenticatedUpgrade:'DENIED',foreignOrigin:'DENIED',foreignRoom:'DENIED',clientEventInjection:'DENIED',independentRoomIsolation:'PASS',production:false}));
}finally{for(const c of clients){try{c.socket?.close(1000,'Test complete')}catch{}}await mf.dispose()}
