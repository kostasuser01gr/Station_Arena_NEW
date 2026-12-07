import {migrationStatements} from './v7-migrations.mjs';
// Real workerd/SQLite/WebSocket experiment, not a production load test.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
const {Miniflare,convertV4MiniflareOptions}=await import(pathToFileURL(process.env.SA_MINIFLARE_MODULE).href);
const base='http://station-arena.test',N=25;
const percentile=(a,p)=>a.slice().sort((x,y)=>x-y)[Math.min(a.length-1,Math.floor(a.length*p))];
async function until(test,timeout=12000){const end=Date.now()+timeout;while(!test()){if(Date.now()>end)throw Error('Timed out waiting for consistent client state');await sleep(20)}}
async function match(mode){
 const mf=new Miniflare(convertV4MiniflareOptions({modules:[{type:'ESModule',path:resolve('integration/realtime-worker.mjs'),contents:readFileSync('integration/realtime-worker.mjs','utf8')},{type:'ESModule',path:resolve('worker/index.mjs'),contents:readFileSync('worker/index.mjs','utf8')},{type:'ESModule',path:resolve('worker/room-lifecycle.mjs'),contents:readFileSync('worker/room-lifecycle.mjs','utf8')},{type:'ESModule',path:resolve('worker/lifetime-totals.mjs'),contents:readFileSync('worker/lifetime-totals.mjs','utf8')}],modulesRoot:resolve('.'),compatibilityDate:'2026-07-30',bindings:{MODE:mode},d1Databases:{DB:randomUUID()},d1Persist:false,durableObjects:{ROOM_EVENTS:{className:'StationArenaRoomEvents',useSQLite:true}},durableObjectsPersist:false}));
 const metric={http:0,gets:0,posts:0,upgrades:0,doRequests:0,wsSent:0,wsReceived:0,duplicates:0,d1Statements:0,d1Read:0,d1Written:0,d1MetaComplete:true,roundLatency:[],answerLatency:[],eventLatency:[]};
 const clients=[];let timer,room,active=true,pollTask=Promise.resolve(),failure=null,roundAt=0,answerAt=0,expectedRound=0;
 function observe(r){const number=k=>Number(r.headers.get(k)??0);metric.doRequests+=number('x-benchmark-do-requests');metric.wsSent+=number('x-benchmark-ws-sent');metric.duplicates+=number('x-benchmark-duplicate');metric.d1Statements+=number('x-benchmark-d1-statements');if(!r.headers.has('x-benchmark-d1-read')||!r.headers.has('x-benchmark-d1-written'))metric.d1MetaComplete=false;else{metric.d1Read+=number('x-benchmark-d1-read');metric.d1Written+=number('x-benchmark-d1-written')}}
 async function call(path,body,cookie,measure=true){
  if(measure){metric.http++;metric[body===undefined?'gets':'posts']++}
  const r=await mf.dispatchFetch(base+'/api/'+path,{method:body===undefined?'GET':'POST',headers:{...(body===undefined?{}:{Origin:base,'Content-Type':'application/json'}),...(cookie?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)});
  if(measure)observe(r);
  const data=await r.json();assert.equal(r.status,200,JSON.stringify(data));return {data,cookie:r.headers.get('set-cookie')?.split(';')[0]};
 }
 function apply(c,s){
  if(c.view&&(s.round<c.view.round||(c.view.status==='finished'&&s.status!=='finished')))return;
  c.view=s;
  if(s.round===expectedRound&&roundAt&&!c.observedRounds.has(expectedRound)){c.observedRounds.add(expectedRound);metric.roundLatency.push(Date.now()-roundAt)}
  if(s.round===expectedRound&&answerAt&&s.players.every(p=>p.answered)&&!c.observedAnswers.has(expectedRound)){c.observedAnswers.add(expectedRound);metric.answerLatency.push(Date.now()-answerAt)}
 }
 async function refresh(c){const {data}=await call('rooms/'+room,undefined,c.cookie);apply(c,data)}
 async function connect(c){
  metric.http++;metric.upgrades++;
  const r=await mf.dispatchFetch(base+'/api/rooms/'+room+'/events',{headers:{Origin:base,Upgrade:'websocket',Cookie:c.cookie}});
  assert.equal(r.status,101);observe(r);const ws=r.webSocket;assert.ok(ws);c.socket=ws;c.ready=false;
  c.queue=Promise.resolve();
  ws.addEventListener('message',e=>{
   metric.wsReceived++;
   c.queue=c.queue.then(async()=>{
    const event=JSON.parse(e.data);assert.equal(event.version,1);
    if(event.kind==='snapshot'){c.revision=event.revision;apply(c,event.snapshot);c.ready=true;return}
    if(event.revision<=c.revision)return;
    assert.equal(event.revision,c.revision+1,'event gap');c.revision=event.revision;metric.eventLatency.push(Math.max(0,Date.now()-event.at));
    if(event.kind==='round'){await refresh(c);return}
    assert.equal(event.kind,'answered');
    if(c.view.round===event.round&&c.view.status==='active')apply(c,{...c.view,players:c.view.players.map(p=>p.id===event.playerId?{...p,answered:1}:p)});
   }).catch(e=>{failure=e});
  });
  ws.accept();await until(()=>c.ready||failure);if(failure)throw failure;
 }
 const failCheck=()=>{if(failure)throw failure};
 try{
  const db=await mf.getD1Database('DB');
  for(const name of readdirSync('migrations').filter(x=>x.endsWith('.sql')).sort()){
   const sql=readFileSync('migrations/'+name,'utf8');
   await db.batch(migrationStatements(sql).map(x=>db.prepare(x)));
  }
  await db.batch(Array.from({length:6},(_,i)=>db.prepare('INSERT INTO questions VALUES(?,?,?,?,?,?,?,?,?)').bind('q'+i,'synthetic',1,JSON.stringify({el:'Synthetic '+i,en:'Synthetic '+i}),JSON.stringify([{id:'a',text:{el:'A',en:'A'}},{id:'b',text:{el:'B',en:'B'}}]),'a',JSON.stringify({el:'Synthetic',en:'Synthetic'}),'SYNTHETIC',1)));
  const logins=await Promise.all(Array.from({length:N+1},(_,i)=>call('login',{name:'Synthetic '+i},undefined,false)));
  for(const login of logins.slice(0,N))clients.push({cookie:login.cookie,observedRounds:new Set(),observedAnswers:new Set(),view:null});
  room=(await call('rooms/create',{},clients[0].cookie,false)).data.id;
  await Promise.all(clients.slice(1).map(c=>call('rooms/join',{id:room},c.cookie,false)));
  if(mode==='events'){
   // Real gateway tests: origin and membership; never send a client-supplied event.
   for(const [origin,cookie,expected] of [['http://untrusted.test',clients[0].cookie,403],[base,logins[N].cookie,404]]){
    const denied=await mf.dispatchFetch(base+'/api/rooms/'+room+'/events',{headers:{Origin:origin,Upgrade:'websocket',Cookie:cookie}});
    assert.equal(denied.status,expected);
   }
   await Promise.all(clients.map(connect));
  }else{
   await Promise.all(clients.map(refresh));
   timer=setInterval(()=>{if(!active)return;pollTask=pollTask.then(()=>Promise.all(clients.map(refresh))).catch(e=>{failure=e})},5000);
  }
  const start=Date.now();
  // Five fixed-duration rounds, same authoritative mutations and answer submissions.
  for(let round=1;round<=5;round++){
   expectedRound=round;answerAt=0;roundAt=Date.now();
   await call('rooms/'+room+'/advance',{round:round-1},clients[0].cookie);
   await sleep(5200);await until(()=>clients.every(c=>c.view?.round===round)||failure);failCheck();
   answerAt=Date.now();
   await Promise.all(clients.map(c=>call('rooms/'+room+'/answer',{round,option:'a'},c.cookie)));
   await call('rooms/'+room+'/answer',{round,option:'a'},clients[0].cookie);
   await sleep(5200);await until(()=>clients.every(c=>c.view?.round===round&&c.view.players.every(p=>p.answered))||failure);failCheck();
   assert.equal((await db.prepare('SELECT COUNT(*) n FROM attempts WHERE room_id=? AND round=?').bind(room,round).first()).n,N);
   if(round===3){
    if(mode==='events'){const c=clients[1];c.socket.close(1000,'Test reconnect');await c.queue;await connect(c);assert.equal(c.view.round,round);assert.equal(c.view.players.filter(p=>p.answered).length,N)}
    else await refresh(clients[1]);
   }
  }
  await call('rooms/'+room+'/advance',{round:5},clients[0].cookie);
  await until(()=>clients.every(c=>c.view?.status==='finished')||failure);failCheck();
  active=false;clearInterval(timer);await pollTask;await Promise.all(clients.map(c=>c.queue));failCheck();
  assert.ok(clients.every(c=>c.view.players.every(p=>p.points===600)));
  assert.equal((await db.prepare('SELECT COUNT(*) n FROM attempts WHERE room_id=?').bind(room).first()).n,125);
  if(mode==='events'){assert.equal(metric.duplicates,5);assert.ok(metric.wsReceived>=125*N);assert.ok(metric.doRequests>0)}
  assert.equal(metric.roundLatency.length,125);assert.equal(metric.answerLatency.length,125);
  const elapsedMs=Date.now()-start;
  const summary={mode,clients:N,rounds:5,elapsedMs,http:metric.http,gets:metric.gets,posts:metric.posts,upgrades:metric.upgrades,doRequests:metric.doRequests,wsSent:metric.wsSent,wsReceived:metric.wsReceived,duplicateEventsSuppressed:metric.duplicates,d1Statements:metric.d1Statements,d1RowsRead:metric.d1MetaComplete?metric.d1Read:null,d1RowsWritten:metric.d1MetaComplete?metric.d1Written:null,roundLatencyP95Ms:percentile(metric.roundLatency,.95),answerLatencyP95Ms:percentile(metric.answerLatency,.95),eventLatencyP95Ms:metric.eventLatency.length?percentile(metric.eventLatency,.95):null,uniqueAnswers:125,pointsPerPlayer:600,production:false};
  console.log(JSON.stringify({result:'PASS',scenario:'realtime-transport-comparison',...summary}));return summary;
 }finally{active=false;clearInterval(timer);for(const c of clients){try{c.socket?.close(1000,'Complete')}catch{}}await mf.dispose()}
}
const polling=await match('polling'),events=await match('events');
assert.equal(events.posts,polling.posts);
console.log(JSON.stringify({result:'PASS',scenario:'realtime-comparison-verdict',pollingHttp:polling.http,eventHttp:events.http,httpRequestsSaved:polling.http-events.http,pollingD1Statements:polling.d1Statements,eventD1Statements:events.d1Statements,roundLatencyP95Ms:[polling.roundLatencyP95Ms,events.roundLatencyP95Ms],answerLatencyP95Ms:[polling.answerLatencyP95Ms,events.answerLatencyP95Ms],production:false,qualification:'Synthetic transport only; no provider duration/CPU metering or production admission; prototype has no atomic cross-store outbox or revocation synchronization.'}));
