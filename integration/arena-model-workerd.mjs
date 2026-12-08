import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {migrationStatements} from './v7-migrations.mjs';
const {Miniflare,convertV4MiniflareOptions}=await import(pathToFileURL(process.env.SA_MINIFLARE_MODULE).href);
const files=['integration/arena-model-fixture.mjs',...readdirSync('worker').filter(p=>p.endsWith('.mjs')).map(p=>'worker/'+p)];
const mf=new Miniflare(convertV4MiniflareOptions({modules:files.map(path=>({type:'ESModule',path:resolve(path),contents:readFileSync(path,'utf8')})),modulesRoot:resolve('.'),compatibilityDate:'2026-07-30',bindings:{SA_ARENA_MODEL:'1',SA_MEASURE_MANAGED:'1'},d1Databases:{DB:randomUUID()},d1Persist:false,durableObjects:{ROOM_EVENTS:{className:'StationArenaRoomEvents',useSQLite:true}},durableObjectsPersist:false}));
const base='http://station-arena.test',sockets=[];
const meter={get:0,post:0,upgrade:0,bodyBytes:0,wsPayloadBytes:0,d1:{statements:0,read:0,written:0,incomplete:0,sqlMs:0,sqlSamples:0}};
function count(r,kind){meter[kind]++;const stats=JSON.parse(r.headers.get('x-test-gateway-db'));assert.ok(stats);
 for(const key of Object.keys(meter.d1))meter.d1[key]+=stats[key];}
const doProbe=(kind,id)=>mf.dispatchFetch(base+'/__synthetic-measure/'+kind+'/'+id).then(r=>r.json());

async function waitFor(test){for(let i=0;i<120;i++){if(test())return;await new Promise(r=>setTimeout(r,25));}assert.fail('Managed WebSocket convergence timed out');}
async function call(path,payload,cookie,status=200){
 const p=payload!==undefined,headers={...(p?{Origin:base,'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{})};
 const r=await mf.dispatchFetch(base+'/api/'+path,{method:p?'POST':'GET',headers,body:p?JSON.stringify(payload):undefined});
 count(r,p?'post':'get');const raw=await r.text();meter.bodyBytes+=Buffer.byteLength(raw);const data=JSON.parse(raw);assert.equal(r.status,status,path+' '+JSON.stringify(data));return {data,cookie:r.headers.get('set-cookie')?.split(';')[0]};
}
try{
 const db=await mf.getD1Database('DB'),run=(sql,...args)=>db.prepare(sql).bind(...args).run();
 for(const path of readdirSync('migrations').filter(x=>x.endsWith('.sql')).sort())await db.batch(migrationStatements(readFileSync('migrations/'+path,'utf8')).map(s=>db.prepare(s)));
 await db.batch(migrationStatements(readFileSync('deployment/arena-match-model.candidate.sql','utf8')).map(s=>db.prepare(s)));
 for(let i=0;i<8;i++)await run('INSERT INTO questions VALUES(?,?,?,?,?,?,?,?,?)','q'+i,'synthetic',1,JSON.stringify({en:'Synthetic',el:'Synthetic'}),JSON.stringify([{id:'a',text:{en:'A',el:'A'}},{id:'b',text:{en:'B',el:'B'}}]),'a',JSON.stringify({en:'Synthetic',el:'Synthetic'}),'SYNTHETIC',1);
 const sizeBytes=async()=>{const size=(await db.prepare('SELECT 1').all()).meta?.size_after;return Number.isFinite(size)?size:null;};
 const startBytes=await sizeBytes();
 const register=async name=>(await call('login',{name},(await call('register/prepare',{})).cookie));
 const owner=await register('Κώστας'),guest=await register('Νίκος'),outsider=await register('Μάνος');
 const p=owner.data.profile.id,g=guest.data.profile.id,code='a'.repeat(24);
 await run("INSERT INTO rooms(id,host,created,status,round) VALUES(?,?,?,'finished',5)",code,p,Date.now()-40000);
 await run('INSERT INTO members(room_id,player_id) VALUES(?,?),(?,?)',code,p,code,g);
 await run('INSERT INTO attempts(id,player_id,question_id,room_id,round,answer,correct,points,created) VALUES(?,?,?,?,?,?,?,?,?)','original-score',p,'q0',code,1,'a',1,120,Date.now()-40000);
 const old=(await db.prepare("SELECT * FROM attempts WHERE id='original-score'").all()).results;
 const root='v8/arena-lobbies/'+code;
 await call(root,undefined,null,401);
 await call(root+'/adopt',{},outsider.cookie,404);
 await call(root,undefined,outsider.cookie,404);
 const lobbyEvents=async credentials=>{const r=await mf.dispatchFetch(base+'/api/'+root+'/events',{headers:{Origin:base,Upgrade:'websocket',...credentials}});count(r,'upgrade');return r;};
 assert.equal((await lobbyEvents({})).status,401);
 assert.equal((await lobbyEvents({Cookie:outsider.cookie,Origin:'http://other.synthetic'})).status,403);
 const a=(await call(root+'/adopt',{},owner.cookie)).data;
 assert.equal(a.code,code);assert.equal(a.memberCount,2);assert.equal(a.matchId,null);
 assert.equal((await lobbyEvents({Cookie:outsider.cookie})).status,404);
 const cohort=[owner,guest,outsider];
 for(let batch=0;batch<6;batch++){
  const size=Math.min(4,22-batch*4);
  cohort.push(...await Promise.all(Array.from({length:size},()=>register('Δοκιμή'))));
 }
 await Promise.all(cohort.slice(2).map(x=>call(root+'/join',{},x.cookie)));
 const populated=(await call(root,undefined,owner.cookie)).data;
 assert.equal(populated.memberCount,25);
 const op={revision:populated.revision,operationId:randomUUID()};
 await call(root+'/rematch',op,owner.cookie,409);
 await Promise.all(cohort.map(x=>call(root+'/presence',{},x.cookie)));
 await Promise.all(cohort.map(x=>call(root+'/ready',{epoch:a.readyEpoch},x.cookie)));
 const m=(await call(root+'/rematch',op,owner.cookie)).data;
 assert.notEqual(m.matchId,code);
 let lobbySocketError;
 async function connectLobby(who){
  const res=await lobbyEvents({Cookie:who.cookie});assert.equal(res.status,101);
  const socket=res.webSocket,entry={socket,frames:0,stamp:null};sockets.push(entry);
  socket.addEventListener('message',e=>{
   try{
    meter.wsPayloadBytes+=Buffer.byteLength(e.data);assert.deepEqual(JSON.parse(e.data),{version:1,kind:'lobby-dirty',code});
    entry.frames++;entry.stamp=performance.now();
   }catch(error){lobbySocketError=error;}
  });
  socket.accept();return entry;
 }
 const lobbyClients=await Promise.all(cohort.map(connectLobby));
 await waitFor(()=>lobbySocketError||lobbyClients.every(x=>x.frames>0));if(lobbySocketError)throw lobbySocketError;
 await new Promise(resolve=>setTimeout(resolve,150));
 const preReplay=await doProbe('lobby',code);
 const replayViews=await Promise.all(cohort.map(x=>call(root+'/join',{},x.cookie)));
 assert.ok(replayViews.every(x=>x.data.revision===replayViews[0].data.revision));
 await new Promise(resolve=>setTimeout(resolve,150));
 const afterReplay=await doProbe('lobby',code), replayInvalidations=afterReplay.invalidate-preReplay.invalidate;
 assert.equal(replayInvalidations,0);
 const latency=[],applicationLatency=[];
 let snapshotRequests=0;
 async function observeTransition(work,expected){
  // Wait out any currently queued prior invalidation; round changes remain synthetic and explicit.
  await new Promise(resolve=>setTimeout(resolve,150));
  const before=lobbyClients.map(x=>x.frames),startTime=performance.now();
  const result=await work();
  await waitFor(()=>lobbySocketError||lobbyClients.every((x,i)=>x.frames>before[i]));if(lobbySocketError)throw lobbySocketError;
  latency.push(...lobbyClients.map(x=>x.stamp-startTime));
  await Promise.all(cohort.map(async x=>{
   snapshotRequests++;const snap=(await call(root,undefined,x.cookie)).data;
   assert.equal(snap.phase,expected);applicationLatency.push(performance.now()-startTime);
  }));
  return result;
 }
 assert.equal((await call(root+'/rematch',op,owner.cookie)).data.matchId,m.matchId);
 const prefix='rooms/'+m.matchId;
 await call(prefix+'/advance',{round:0},owner.cookie,409);
 await call('rooms/join',{id:m.matchId},guest.cookie,404);
 const advance=(action,round,generation,cookie=owner.cookie,operationId=randomUUID(),status=200)=>
  call(root+'/round',{operationId,matchId:m.matchId,action,round,generation},cookie,status);
 let socketFailure;
 async function connect(who){
  const upgrade=await mf.dispatchFetch(base+'/api/'+prefix+'/events',{headers:{Origin:base,Upgrade:'websocket',Cookie:who.cookie}});
  count(upgrade,'upgrade');assert.equal(upgrade.status,101);const socket=upgrade.webSocket;
  const entry={socket,revision:0,ready:false,closed:false};sockets.push(entry);
  socket.addEventListener('close',()=>{entry.closed=true;});
  socket.addEventListener('message',e=>{
   try{
    meter.wsPayloadBytes+=Buffer.byteLength(e.data);const frame=JSON.parse(e.data);assert.equal(frame.room,m.matchId);
    if(frame.kind==='snapshot'){assert.equal(frame.snapshot.players.length,25);entry.ready=true;}
    else {assert.equal(frame.kind,'events');for(const event of frame.events)assert.equal(Object.hasOwn(event,'answer'),false);}
    entry.revision=Math.max(entry.revision,frame.kind==='snapshot'?frame.revision:frame.events.at(-1)?.revision??0);
   }catch(e){socketFailure=e;}
  });socket.accept();return entry;
 }
 const online=await Promise.all(cohort.map(connect));
 await waitFor(()=>socketFailure||online.every(x=>x.ready&&!x.closed));if(socketFailure)throw socketFailure;
 const opened=(await observeTransition(()=>advance('open',0,0),'open')).data;
 assert.equal(opened.round,1);assert.equal(opened.generation,1);
 const latest=(await db.prepare('SELECT MAX(revision) n FROM room_events WHERE room_id=?').bind(m.matchId).first()).n;
 assert.ok(latest>=1);
 await waitFor(()=>socketFailure||online.every(x=>x.revision>=latest&&!x.closed));if(socketFailure)throw socketFailure;
 online[24].socket.close();online[24]=await connect(cohort[24]);
 await waitFor(()=>socketFailure||(online[24].ready&&online[24].revision>=latest));if(socketFailure)throw socketFailure;
 assert.equal((await call(root,undefined,cohort[24].cookie)).data.matchId,m.matchId);
 await call(prefix+'/answer',{round:1,generation:0,option:'a'},guest.cookie,409);
 await call(prefix+'/answer',{round:1,generation:1,option:'a'},guest.cookie);
 await call(prefix+'/answer',{round:1,generation:1,option:'a'},guest.cookie);
 await run('UPDATE rooms SET deadline=? WHERE id=?',Date.now()-1000,m.matchId);
 await run('UPDATE arena_match_round_lifecycle SET deadline=? WHERE match_id=? AND round=1',Date.now()-1000,m.matchId);
 const reviewed=(await observeTransition(()=>advance('deadline',1,1,guest.cookie),'review')).data;
 assert.equal(reviewed.phase,'review');
 const next=(await observeTransition(()=>advance('next',1,1),'open')).data;
 assert.equal(next.round,2);
 await run('UPDATE rooms SET deadline=? WHERE id=?',Date.now()-1000,m.matchId);
 await run('UPDATE arena_match_round_lifecycle SET deadline=? WHERE match_id=? AND round=2',Date.now()-1000,m.matchId);
 const paused=(await observeTransition(()=>advance('deadline',2,1,guest.cookie),'paused')).data;
 assert.equal(paused.phase,'paused');
 await advance('next',2,1,owner.cookie,randomUUID(),409);
 await call(root+'/presence',{},owner.cookie);await call(root+'/presence',{},guest.cookie);
 await call(root+'/ready',{epoch:paused.readyEpoch},owner.cookie);
 await call(root+'/ready',{epoch:paused.readyEpoch},guest.cookie);
 const healthyQuestion=(await db.prepare('SELECT question_id FROM rooms WHERE id=?').bind(m.matchId).first()).question_id;
 // With no enabled alternative, a healthy round must resume its original question.
 await run('UPDATE questions SET enabled=0 WHERE id<>?',healthyQuestion);
 await advance('resume',2,1,guest.cookie,randomUUID(),409);
 const presenceCounts=await db.prepare('SELECT COUNT(*) n,MAX(seen_at) latest FROM arena_lobby_presence WHERE lobby_code=?').bind(code).first();
 lobbyClients[24].socket.close();lobbyClients[24]=await connectLobby(cohort[24]);
 await waitFor(()=>lobbySocketError||lobbyClients[24].frames>0);if(lobbySocketError)throw lobbySocketError;
 const again=(await observeTransition(()=>advance('resume',2,1),'open')).data;
 assert.deepEqual(await db.prepare('SELECT COUNT(*) n,MAX(seen_at) latest FROM arena_lobby_presence WHERE lobby_code=?').bind(code).first(),presenceCounts,'Observers did not write leases');
 assert.equal((await db.prepare('SELECT question_id FROM rooms WHERE id=?').bind(m.matchId).first()).question_id,healthyQuestion);
 await run('UPDATE questions SET enabled=1');
 const p95=x=>Math.round(x.sort((a,b)=>a-b)[Math.ceil(x.length*.95)-1]);
 const lobbyPushP95Ms=p95(latency),lobbyReadP95Ms=p95(applicationLatency);
 assert.ok(lobbyReadP95Ms<=2000,`25-client p95 exceeded 2s: ${lobbyReadP95Ms}ms`);
 assert.equal(snapshotRequests,125);
 assert.equal(again.round,2);assert.equal(again.generation,2);
 await call(prefix+'/answer',{round:2,generation:1,option:'a'},guest.cookie,409);
 assert.equal((await db.prepare('SELECT COUNT(*) n FROM attempts WHERE room_id=?').bind(m.matchId).first()).n,1);
 assert.deepEqual((await db.prepare("SELECT * FROM attempts WHERE id='original-score'").all()).results,old);
 assert.equal((await db.prepare('SELECT status FROM rooms WHERE id=?').bind(code).first()).status,'finished');
 assert.equal((await db.prepare('PRAGMA foreign_key_check').all()).results.length,0);
 // A participant watching the lobby alone still reconciles an overdue empty round.
 for(const client of online)client.socket.close();
 await waitFor(()=>online.every(x=>x.closed||x.socket.readyState>=2));
 await run('UPDATE rooms SET deadline=? WHERE id=?',Date.now()-1000,m.matchId);
 await run('UPDATE arena_match_round_lifecycle SET deadline=? WHERE match_id=? AND round=2',Date.now()-1000,m.matchId);
 const lobbyOnly=(await call(root+'/presence',{},guest.cookie)).data;
 assert.equal(lobbyOnly.phase,'paused');assert.equal(lobbyOnly.generation,2);
 assert.equal((await db.prepare('SELECT COUNT(*) n FROM attempts WHERE room_id=?').bind(m.matchId).first()).n,1);
 const lobbyDo=await doProbe('lobby',code),matchDo=await doProbe('match',m.matchId);
 assert.equal(meter.d1.incomplete+lobbyDo.d1.incomplete+matchDo.d1.incomplete,0,'D1 measurement metadata incomplete');
 const endBytes=await sizeBytes();
 console.log(JSON.stringify({meter,lobbyDo,matchDo,storageBytes:{start:startBytes,end:endBytes},replayInvalidations,result:'PASS',scenario:'managed-room-match-round-worker',authorization:true,idempotentScoring:true,stableCode:true,managedSimultaneousSockets:25,managedLobbyClients:25,lobbyPushP95Ms,lobbyReadP95Ms,lobbySnapshotRequests:snapshotRequests,lobbyEventSamples:latency.length,eventTriggeredPresenceWrites:0,managedReconnect:true,lobbyOnlyExpiryRecovery:true,emptyRoundPause:true,staleGenerationDenied:true,historyUnchanged:true,production:false}));
 // Focused recovery checks run after metered concurrent scenario so they do not dilute its telemetry.
 const oldQuestion=(await db.prepare('SELECT question_id FROM rooms WHERE id=?').bind(m.matchId).first()).question_id;
 const selectedReplacement=(await db.prepare('SELECT id FROM questions WHERE enabled=1 AND id NOT IN(SELECT question_id FROM room_rounds WHERE room_id=?) ORDER BY id LIMIT 1').bind(m.matchId).first()).id;
 await run('UPDATE questions SET enabled=0');
 await call(root+'/presence',{},owner.cookie);await call(root+'/presence',{},guest.cookie);
 await call(root+'/ready',{epoch:lobbyOnly.readyEpoch},owner.cookie);
 await call(root+'/ready',{epoch:lobbyOnly.readyEpoch},guest.cookie);
 const retry=randomUUID();
 const noReplacement=await advance('resume',2,2,owner.cookie,retry,409);
 assert.equal(noReplacement.data.code,'QUESTION_BANK_UNAVAILABLE');
 assert.equal((await call(root,undefined,owner.cookie)).data.phase,'paused');
 await run('UPDATE questions SET enabled=1 WHERE id=?',selectedReplacement);
 const replaced=(await advance('resume',2,2,owner.cookie,retry)).data;
 assert.equal(replaced.generation,3);assert.equal(replaced.round,2);assert.equal(replaced.phase,'open');
 assert.equal((await advance('resume',2,2,owner.cookie,retry)).data.generation,3);
 assert.notEqual(oldQuestion,selectedReplacement);
 assert.equal((await db.prepare('SELECT question_id FROM room_rounds WHERE room_id=? AND round=2').bind(m.matchId).first()).question_id,selectedReplacement);
 assert.equal((await db.prepare('SELECT COUNT(*) n FROM room_events WHERE room_id=? AND operation=?').bind(m.matchId,'arena-round:'+retry).first()).n,1);
 assert.equal((await db.prepare('SELECT COUNT(*) n FROM attempts WHERE room_id=?').bind(m.matchId).first()).n,1);
 const expired='e'.repeat(24),expiredRoot='v8/arena-lobbies/'+expired,expiredAt=Date.now()-86401000;
 await run("INSERT INTO rooms(id,host,created,status,round,deadline) VALUES(?,?,?,'active',1,?)",expired,p,expiredAt,expiredAt);
 await run('INSERT INTO members(room_id,player_id) VALUES(?,?),(?,?)',expired,p,expired,g);
 const expiredBefore=await db.prepare('SELECT * FROM rooms WHERE id=?').bind(expired).first();
 const released=(await call(expiredRoot+'/adopt',{},owner.cookie)).data;
 assert.equal(released.legacyBusy,0);
 for(const participant of [owner,guest]){
  await call(expiredRoot+'/presence',{},participant.cookie);
  await call(expiredRoot+'/ready',{epoch:released.readyEpoch},participant.cookie);
 }
 const rematched=(await call(expiredRoot+'/rematch',{revision:released.revision,operationId:randomUUID()},owner.cookie)).data;
 assert.equal(rematched.code,expired);assert.notEqual(rematched.matchId,expired);
 assert.equal((await db.prepare('SELECT state FROM arena_matches WHERE id=?').bind(expired).first()).state,'abandoned');
 assert.deepEqual(await db.prepare('SELECT * FROM rooms WHERE id=?').bind(expired).first(),expiredBefore);
 assert.equal((await db.prepare('PRAGMA foreign_key_check').all()).results.length,0);
 console.log(JSON.stringify({result:'PASS',scenario:'isolated-workerd-expired-legacy-and-withdrawn-round-recovery',production:false}));

}finally{for(const entry of sockets){if(entry.socket.readyState===1)entry.socket.close();}await mf.dispose()}
