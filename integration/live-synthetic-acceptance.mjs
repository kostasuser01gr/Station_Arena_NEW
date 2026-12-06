// Bounded live synthetic test of the actual frozen release. Never used in Worker deployment.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {productionSmoke} from '../scripts/production-smoke.mjs';
const base='https://station-arena-new.kostasfoskolakis19.workers.dev',host=new URL(base).hostname;
if(process.env.SA_LIVE_APPROVED!=='1'||process.env.SA_DEPLOYMENT_ORIGIN!==base)throw Error('Explicit isolated live admission required');
const {default:WebSocket}=await import(pathToFileURL(process.env.SA_WS_MODULE).href);
const smoke=await productionSmoke({origin:base,expectedHost:host});console.log(JSON.stringify({scenario:'live-smoke',...smoke,production:true}));
const pins={'/favicon.png':'e83dfb12d209c2da1390e424398f81e745992339073f7e6ef38ae8b5aea1b522','/assets/index-BHghRQSf.js':'bc5d5395ed255baa97c56834b7f38d20c5d52adcdedfff186ea39304bc6369a9','/assets/index-CjNkHAHO.css':'22c2b660f0b2c12fff77b5cb7fa11610f818aa8def081b499d213882cf3ef9ea'};
for(const [path,pin] of Object.entries(pins)){const r=await fetch(base+path,{redirect:'error',signal:AbortSignal.timeout(15000)});assert.equal(r.status,200);assert.equal(createHash('sha256').update(Buffer.from(await r.arrayBuffer())).digest('hex'),pin)}
console.log(JSON.stringify({scenario:'live-assets',result:'PASS',exactAssetsVerified:3,production:true}));
let failure=null,requests=7,frames=0,logicalEvents=0,upgrades=0,gets=0,posts=0;const clients=[],cookies=[];const N=25,prefix='SyntheticLiveAck20261206';
const check=()=>{if(failure)throw failure;if(requests>=1800)throw Error('Bounded validation reserve reached')};
async function until(test,timeout=30000){const end=Date.now()+timeout;while(!test()){check();if(Date.now()>end)throw Error('Timed out waiting for consistent live state');await sleep(25)}check()}
async function call(path,body,cookie,status=200){
 check();requests++;body===undefined?gets++:posts++;
 const start=Date.now();let r;try{r=await fetch(base+'/api/'+path,{method:body===undefined?'GET':'POST',redirect:'error',signal:AbortSignal.timeout(20000),headers:{...(body===undefined?{}:{Origin:base,'Content-Type':'application/json'}),...(cookie?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)})}catch(e){console.error(JSON.stringify({scenario:'live-request-failure',route:path.split('/').at(-1),round:body?.round??null,error:e.name,requests}));throw e}
 assert.equal(r.status,status,'Unexpected status for '+path.split('/')[0]);
 const data=await r.json();console.log(JSON.stringify({scenario:'live-request',route:path.split('/').at(-1).match(/^[a-f0-9]{24}$/)?'snapshot':path.split('/').at(-1),round:body?.round??null,status:r.status,elapsedMs:Date.now()-start}));return {data,cookie:r.headers.get('set-cookie')?.split(';')[0]}
}
function apply(c,view){assert.equal(view.id,c.room);assert.equal(view.realtime,true);assert.ok(Number.isSafeInteger(view.revision));if(view.question)for(const key of ['answer','correctOptionId','correctOptionIds','explanation','source'])assert.equal(Object.hasOwn(view.question,key),false);if(!c.view||view.revision>=c.view.revision)c.view=view}
async function refresh(c){apply(c,(await call('rooms/'+c.room,undefined,c.cookie)).data)}
async function connect(c){
 check();requests++;upgrades++;const ws=new WebSocket(base.replace('https:','wss:')+'/api/rooms/'+c.room+'/events',{origin:base,headers:{Cookie:c.cookie},handshakeTimeout:15000});
 const started=Date.now();c.socket=ws;c.ready=false;c.closed=false;c.chain=Promise.resolve();
 ws.on('open',()=>console.log(JSON.stringify({scenario:'live-websocket-open',elapsedMs:Date.now()-started})));
 ws.on('error',e=>{if(c.socket===ws&&!c.intentional){console.error(JSON.stringify({scenario:'live-websocket-error',error:e.name,message:String(e.message).slice(0,120),elapsedMs:Date.now()-started}));failure=Error('Unexpected websocket failure')}});ws.on('close',(code)=>{if(c.socket===ws){c.closed=true;if(!c.intentional&&!c.revoking){console.error(JSON.stringify({scenario:'live-websocket-close',code,ready:c.ready,elapsedMs:Date.now()-started}));failure=Error('Unexpected websocket closure')}}});
 ws.on('message',raw=>{frames++;c.chain=c.chain.then(async()=>{
  if(c.socket!==ws)return;const f=JSON.parse(raw.toString());assert.equal(f.version,1);assert.equal(f.room,c.room);
  if(f.kind==='snapshot'){assert.equal(f.revision,f.snapshot.revision);apply(c,f.snapshot);c.ready=true;return}
  assert.equal(f.kind,'events');assert.ok(Array.isArray(f.events)&&f.events.length);logicalEvents+=f.events.length;
  for(const e of f.events){assert.equal(Object.hasOwn(e,'answer'),false);assert.equal(Object.hasOwn(e,'points'),false);if(e.revision<=c.view.revision)continue;
   if(e.revision!==c.view.revision+1||e.kind==='round'){await refresh(c);assert.ok(c.view.revision>=e.revision);continue}
   if(e.kind==='answered'){assert.equal(e.round,c.view.round);c.view={...c.view,revision:e.revision,players:c.view.players.map(p=>p.id===e.playerId?{...p,answered:1}:p)}}
   else if(e.kind==='membership'){assert.equal(c.view.status,'lobby');c.view={...c.view,revision:e.revision,players:[...c.view.players,{id:e.playerId,name:e.playerName,points:0,answered:0}]}}
   else throw Error('Unknown event');
  }
 }).catch(e=>{failure=e})});await until(()=>c.ready);return c
}
async function disconnect(c){c.intentional=true;c.socket.close(1000,'Bounded synthetic interruption');await until(()=>c.closed);await c.chain;c.intentional=false}
let roomId;
try{
 const login=await Promise.all(Array.from({length:N},(_,i)=>call('login',{name:prefix+String(i+1)})));
 for(const l of login){assert.ok(l.cookie?.startsWith('__Host-sa_new_session='));cookies.push(l.cookie)}
 roomId=(await call('rooms/create',{},cookies[0])).data.id;assert.match(roomId,/^[a-f0-9]{24}$/);
 for(const cookie of cookies)clients.push({cookie,room:roomId,view:null,intentional:false,revoking:false});
 await connect(clients[0]);await Promise.all(clients.slice(1).map(c=>call('rooms/join',{id:roomId},c.cookie)));await until(()=>clients[0].view.players.length===25);
 await Promise.all(clients.slice(1).map(connect));await until(()=>clients.every(c=>c.view.players.length===25&&c.view.revision===25));
 const started=Date.now(),roundLatency=[],answerLatency=[];let interruptionRecovered=false;
 // Idle with 25 open connections, then resume; this exercises idle wake but does not prove actual DO eviction.
 await sleep(20000);
 for(let round=1;round<=5;round++){
  let t=Date.now();await call('rooms/'+roomId+'/advance',{round:round-1},cookies[0]);await until(()=>clients.every(c=>c.view?.round===round));roundLatency.push(Date.now()-t);
  await sleep(5200);
  const interrupted=round===3?clients[1]:null;if(interrupted)await disconnect(interrupted);
  t=Date.now();await Promise.all(clients.map(c=>call('rooms/'+roomId+'/answer',{round,option:'a'},c.cookie)));
  await call('rooms/'+roomId+'/answer',{round,option:'a'},cookies[0]);
  if(interrupted){await connect(interrupted);assert.equal(interrupted.view.players.filter(p=>p.answered).length,N);interruptionRecovered=true}
  await until(()=>clients.every(c=>c.view?.round===round&&c.view.players.every(p=>p.answered)));answerLatency.push(Date.now()-t);
  await sleep(5200);
 }
 await call('rooms/'+roomId+'/advance',{round:5},cookies[0]);await until(()=>clients.every(c=>c.view.status==='finished'));
 assert.ok(clients.every(c=>c.view.revision===156&&c.view.players.length===25&&c.view.players.every(p=>p.points===600)));
 assert.equal(interruptionRecovered,true);
 // Revocation must be exercised in an ACTIVE room; finished rooms have no future events.
 const extra=await Promise.all([call('login',{name:prefix+'RecoveryHost'}),call('login',{name:prefix+'RecoveryGuest'})]);cookies.push(...extra.map(x=>x.cookie));
 const recoveryId=(await call('rooms/create',{},extra[0].cookie)).data.id;
 const a={cookie:extra[0].cookie,room:recoveryId,view:null,intentional:false,revoking:false},b={cookie:extra[1].cookie,room:recoveryId,view:null,intentional:false,revoking:false};clients.push(a,b);
 await call('rooms/join',{id:recoveryId},b.cookie);await Promise.all([connect(a),connect(b)]);
 await call('rooms/'+recoveryId+'/advance',{round:0},a.cookie);await until(()=>a.view.round===1&&b.view.round===1);
 b.revoking=true;await call('logout',{},b.cookie);await until(()=>b.closed);await call('me',undefined,b.cookie,401);
 assert.equal(clients[0].view.revision,156);
 console.log(JSON.stringify({result:'PASS',scenario:'live-realtime-25',roomId,participants:N,rounds:5,expectedUniqueAnswers:125,journalRevision:156,pointsPerParticipant:600,elapsedMs:Date.now()-started,roundLatencyMaxMs:Math.max(...roundLatency),answerLatencyMaxMs:Math.max(...answerLatency),requests,gets,posts,upgrades,frames,logicalEvents,interruptionRecovered:true,idleWake:'PASS',forcedEviction:'NOT_MEASURED',logoutRevocation:'PASS',production:true}));
}finally{
 for(const c of clients){c.intentional=true;try{c.socket?.close(1000,'Synthetic test ended')}catch{}}
 // Use separate bounded cleanup, even after an assertion failure; do not print cookies.
 await Promise.allSettled(cookies.map(cookie=>fetch(base+'/api/logout',{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),headers:{Origin:base,Cookie:cookie,'Content-Type':'application/json'},body:'{}'})));
}
