import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {writeFileSync,appendFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {randomUUID} from 'node:crypto';
import {readFileSync,readdirSync,existsSync,statSync,mkdtempSync} from 'node:fs';
import {extname,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {migrationStatements} from '../integration/v7-migrations.mjs';
import {release} from '../docs/execution/terminal-release/operational/lifecycle.mjs';
import {createBrowserDiagnostics,attachChromiumPage} from '../docs/execution/terminal-release/transport/browser-diagnostics.mjs';
import {openEvidence} from '../docs/execution/terminal-release/transport/persist.mjs';
import {latencyStats} from '../docs/execution/terminal-release/transport/gate.mjs';
import {qualifyBrowser} from '../docs/execution/terminal-release/transport/boundary.mjs';
import {makeBrowserBudget,installBrowserBudgetRoutes} from '../docs/execution/terminal-release/transport/browser-budget.mjs';

// Separate local-only evidence lane; never creates or redeems a live grant.
async function collectLoopback({mf,chromium,executablePath,directory,origin}){
 const u=new URL(origin);
 assert(u.protocol==='https:'&&u.hostname==='127.0.0.1'&&u.port,'local HTTPS only');
 const expiresMs=Date.now()+19*60*1000;
 const plan={aggregate:2800,setup:1050,sustain:1100,verification:200,nonBrowser:150,reserve:300};
 const budget=makeBrowserBudget(plan,expiresMs);
 const pin=release.assetDigest, now=()=>performance.now();
 const journal=openEvidence(directory);
 const raw=resolve(directory,'transport.ndjson');let records=0;
 writeFileSync(raw,'',{flag:'wx',mode:0o600});
 const physicalByClient=new Map(),windowDisruptions=[];
 let windowFault=null;
 const activeSet=id=>{if(!physicalByClient.has(id))physicalByClient.set(id,new Set());return physicalByClient.get(id);};
 const countsNow=()=>Array.from({length:25},(_,i)=>{const id='c'+String(i+1).padStart(2,'0');return {clientId:id,sockets:activeSet(id).size};});
 const exactlyOne=()=>countsNow().every(c=>c.sockets===1);
 const diagnostics=createBrowserDiagnostics({clock:now,maxEvents:5000,onEvent(row){
  if(++records>12000)throw Error('bounded incremental transport evidence exceeded');
  appendFileSync(raw,JSON.stringify(row)+'\n',{flush:true});
  if(row.source==='physical'&&row.channel==='lobby'){
   const active=activeSet(row.client);
   if(row.event==='handshake'&&row.status===101&&row.socket)active.add(row.socket);
   if(row.event==='close'&&row.socket)active.delete(row.socket);
   if(windowOpen&&['handshake','close','error'].includes(row.event)){
    const kind=row.event==='close'?'socket_close':row.event==='error'?'socket_error':row.status!==101?'handshake_failed':'socket_replaced';
    if(windowDisruptions.length<5000)windowDisruptions.push({kind,atMs:row.tMs,clientId:row.client});
    windowFault??={kind,clientId:row.client,atMs:row.tMs,counts:countsNow()};
   }
  }
 }});
 const meta={mode:'LOCAL_WORKERD_BROWSER_ONLY',browser:'chromium',browserVersion:null,source:release.appSource,driverSha:process.env.GITHUB_SHA,providerTelemetry:'NOT_AVAILABLE'};
 let browser,outcome='INCOMPLETE',windowOpen=false,physical=null,latency=[],logicalRecovery=[],serverEvidence=null;
 const contexts=[],participants=[], observed=[];
 const samplesPath=resolve(directory,'physical-samples.ndjson');writeFileSync(samplesPath,'',{flag:'wx',mode:0o600});
 let sampleCoverage=true,baseline=null;
 const collectSample=edge=>{const sample=diagnostics.samplePhysical(edge);if(observed.length>=1500){sampleCoverage=false;throw Error('physical samples bounded limit');}
 observed.push(sample);try{appendFileSync(samplesPath,JSON.stringify(sample)+'\n',{flush:true});}catch{sampleCoverage=false;throw Error('physical evidence write failed');}
 const ids=new Map(sample.connected.map(x=>[x.clientId,x.connectionId]));
 assert(sample.connected.length===25&&ids.size===25&&new Set(ids.values()).size===25,'physical socket identity not one-to-one');
 if(edge==='start')baseline=ids;
 else assert(baseline&&[...ids].every(([id,socket])=>baseline.get(id)===socket),'physical socket identity changed');
 assert(!windowFault,'physical transport disruption inside sustained window');
 };
 const binding={transaction:'LOCAL_SYNTHETIC_ONLY',source:release.appSource,stagingVersion:'LOCAL_WORKERD_NO_PROVIDER_VERSION'};
 let browserReceipt;
 const time=()=>Math.round(now());
 const bounded=()=>budget.take();
 const probe=async path=>{bounded();return mf.dispatchFetch(origin+path,{redirect:'error',signal:AbortSignal.timeout(8000)});};
 const allowed=new Set(['register/prepare','login','rooms/create']);
 const button=(p,name)=>p.getByRole('button',{name,exact:true});
 const headline=(p,name)=>p.getByRole('heading',{name,exact:true});
 const wait=async(pred,name,ms=20000)=>{const end=now()+ms;while(now()<end){if(await pred())return;await delay(100);}throw Error(name);};
 async function enroll(i){
  const c=await browser.newContext({viewport:{width:1280,height:850},serviceWorkers:'block',ignoreHTTPSErrors:true}),clientId=diagnostics.ids[i];
  contexts.push(c);
  await installBrowserBudgetRoutes(c,{budget,
   allowHttp:r=>{
    const u=new URL(r.url()),p=u.pathname.replace(/^\/api\//,'');
    return u.origin===origin&&(['GET','HEAD'].includes(r.method())||
     (r.method()==='POST'&&(allowed.has(p)||/^v8\/arena-lobbies\/[0-9a-f]{24}\/(adopt|join|presence|ready|rematch|round)$/.test(p))));
   },
   allowWs:url=>{
    const u=new URL(url);
    return u.origin===origin.replace('https:','wss:')&&/^\/api\/v8\/arena-lobbies\/[a-f0-9]{24}\/events$/.test(u.pathname);
   }
  });
  const p=await c.newPage();await attachChromiumPage({context:c,page:p,origin,client:clientId,sink:diagnostics});
  const data={context:c,page:p,clientId,profile:null,opened:new Set(),pushes:0};participants[i]=data;
  p.on('websocket',socket=>{
   const u=new URL(socket.url());if(u.origin!==origin.replace('https:','wss:')||!/^\/api\/v8\/arena-lobbies\/[a-f0-9]{24}\/events$/.test(u.pathname))return;
   socket.on('framereceived',({payload})=>{data.opened.add(socket);if(typeof payload==='string'&&payload.length<4096){try{if(JSON.parse(payload).kind==='lobby-dirty')data.pushes++;}catch{}}});socket.on('close',()=>data.opened.delete(socket));
  });
  p.on('pageerror',()=>journal.append('observation',{clientId,atMs:time(),category:'BROWSER_ERROR'}));
  p.on('requestfailed',()=>journal.append('observation',{clientId,atMs:time(),category:'NETWORK_FAILURE'}));
  p.on('crash',()=>journal.append('process-stop',{clientId,atMs:time(),category:'PAGE_TERMINATED'}));
  const loaded=await p.goto(origin,{waitUntil:'domcontentloaded'});assert.equal(new URL(loaded.url()).origin,origin);
  await p.locator('#entry-language').selectOption('el');
  await p.locator('#player-name').fill('Synthetic Arena Verify '+String.fromCharCode(65+i));
  const logged=p.waitForResponse(r=>new URL(r.url()).pathname==='/api/login'&&r.request().method()==='POST');
  await button(p,'Δημιουργία νέου προφίλ').click();const response=await logged;assert.equal(response.status(),200);
  data.profile=(await response.json()).profile.id;assert(data.profile);
  await p.locator('.app-shell').waitFor();
  await p.getByRole('navigation',{name:'Κύρια πλοήγηση',exact:true}).getByRole('button',{name:/^Αρένα/}).click();
  return data;
 }
 const status=(p,code)=>p.evaluate(async code=>{const r=await fetch('/api/v8/arena-lobbies/'+code,{cache:'no-store'});if(!r.ok)throw Error('snapshot unavailable');return r.json()},code);
 try{
  browser=await chromium.launch({executablePath,headless:true,args:['--no-proxy-server','--ignore-certificate-errors','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--disable-background-timer-throttling','--disable-renderer-backgrounding']});
  meta.browserVersion=browser.version();
  browser.on('disconnected',()=>{if(outcome==='INCOMPLETE')journal.append('process-stop',{atMs:time(),category:'BROWSER_TERMINATED'})});
  // Local fixture readiness only; no provider admission or live grant.
  await wait(async()=>{try{return (await probe('/api/health')).ok;}catch{return false;}},'admitted staging route did not become ready',25000);
  const index=await probe('/');assert(index.ok);
  const entry=(await index.text()).match(/src="(\/assets\/index-[A-Za-z0-9_-]+\.js)"/)?.[1];assert(entry);
  const asset=await probe(entry);assert(asset.ok);const actualAssetDigest=createHash('sha256').update(Buffer.from(await asset.arrayBuffer())).digest('hex');
  console.log(JSON.stringify({event:'LOCAL_ASSET_IDENTITY',actualAssetDigest,expectedAssetDigest:pin,matched:actualAssetDigest===pin}));
  assert.equal(actualAssetDigest,pin,'frozen client asset digest mismatch');
  const owner=await enroll(0),p=owner.page;
  await button(p,'Νέο δωμάτιο').click();await p.locator('.room-code').waitFor();
  const code=(await p.locator('.room-code').textContent()).trim();assert.match(code,/^[a-f0-9]{24}$/);
  await button(p,'Μόνιμο δωμάτιο').click();await headline(p,'Δωμάτιο '+code).waitFor();await wait(()=>owner.opened.size,'first genuine lobby socket required');
  for(let i=1;i<25;i+=5)await Promise.all(Array.from({length:Math.min(5,25-i)},(_,n)=>i+n).map(async index=>{
   const x=await enroll(index),page=x.page;
   await page.getByLabel('Κωδικός μόνιμου δωματίου',{exact:true}).fill(code);
   await button(page,'Άνοιγμα δωματίου').click();await headline(page,'Δωμάτιο '+code).waitFor();
   await button(page,'Είσοδος στο δωμάτιο').click();await wait(()=>x.opened.size,'participant WebSocket required');
  }));
  assert.equal(new Set(participants.map(x=>x.profile)).size,25);
  // Direct RPC on a local-only DO fixture; never a provider endpoint or browser control.
  // This exercises a genuine server-originated close instead of emulated offline.
  const ns=await mf.getDurableObjectNamespace('ROOM_EVENTS');
  const stub=ns.get(ns.idFromName('arena-lobby:'+code));
  const serverState=()=>stub.syntheticHybridSocketState(code);
  const onePerPlayer=x=>x.open===25&&x.distinctPlayers===25&&x.maximumPerPlayer===1;
  await wait(async()=>onePerPlayer(await serverState())&&exactlyOne(),'initial server/browser socket agreement failed',6000);
  const peer=participants[24], old=[...peer.opened],oldPhysical=[...activeSet(peer.clientId)];
  const before=await status(peer.page,code);
  const serverBefore=await stub.syntheticHybridSocketState(code,peer.profile);
  assert.equal(serverBefore.open,1);
  assert.equal(oldPhysical.length,1);assert.equal(old.length,1);
  diagnostics.record(peer.clientId,'recovering',{source:'runner'});const recovering=now();
  const close=await stub.syntheticHybridClosePeer(code,peer.profile);
  assert(close.closeInitiated&&close.selected===1);
  serverEvidence={before:serverBefore,close,after:null,start:null,end:null};
  // Require the old CDP socket to be gone, not merely a new open callback.
  await wait(()=>!activeSet(peer.clientId).has(oldPhysical[0])&&[...peer.opened].every(s=>!old.includes(s))&&peer.opened.size===1&&activeSet(peer.clientId).size===1,'server-originated close/reconnect did not retire the old physical socket',8500);
  const serverAfter=await stub.syntheticHybridSocketState(code,peer.profile);
  assert.equal(serverAfter.open,1);assert.equal(serverAfter.maximumPerPlayer,1);
  serverEvidence.after=serverAfter;
  const current=await status(peer.page,code);
  for(const key of ['code','matchId','round','phase','generation'])assert.deepEqual(current[key],before[key],'recovery state mismatch: '+key);
  assert.equal(current.code,code);
  const me=await peer.page.evaluate(async()=>{const r=await fetch('/api/me',{cache:'no-store'});return (await r.json()).profile.id;});assert.equal(me,peer.profile);
  diagnostics.record(peer.clientId,'snapshot',{source:'runner',revision:current.revision});diagnostics.record(peer.clientId,'recovered',{source:'runner'});
  logicalRecovery=[{clientId:peer.clientId,durationMs:Math.round(now()-recovering),exactState:true}];
  assert(logicalRecovery[0].durationMs<=10000,'recovery exceeded 10 seconds');
  console.log(JSON.stringify({event:'LOCAL_SERVER_RECOVERY',durationMs:logicalRecovery[0].durationMs,serverEvidence}));
  for(let i=0;i<25;i+=5)await Promise.all(participants.slice(i,i+5).map(async x=>{await button(x.page,'Είμαι έτοιμος/η').click();await button(x.page,'Έχεις δηλώσει ετοιμότητα').waitFor();}));
  await button(p,'Έναρξη αγώνα').click();await button(p,'Άνοιγμα γύρου').waitFor();
  const counts=participants.map(x=>x.pushes);
  const trigger=now();
  const samples=participants.map(x=>headline(x.page,'Γύρος 1').waitFor({timeout:7500}).then(()=>{
   const ms=Math.round(now()-trigger),sample={clientId:x.clientId,ms};latency.push(sample);journal.append('latency',{...sample,atMs:time()});
  }));
  await Promise.all([button(p,'Άνοιγμα γύρου').click(),...samples]);
  assert.equal(latency.length,25);
  assert(latencyStats(latency.map(x=>x.ms)).p95Ms<=2000,'initial browser synchronization exceeded p95');
  assert(participants.slice(1).every((x,i)=>x.pushes>counts[i+1]),'expected invalidation frames not observed');
  await wait(()=>diagnostics.summarize().logical.clients.every(x=>x.verifiedHandshakes>=1),'independent handshake observations incomplete',5000);
  // Do not start a ten-minute run with overlapping old/new sockets. No socket is filtered out.
  await wait(()=>exactlyOne()&&participants.every(x=>x.opened.size===1),'pre-window one-to-one socket stabilization failed',6000);
  await delay(1000);
  assert(exactlyOne()&&participants.every(x=>x.opened.size===1),'pre-window one-to-one socket stability lost');
  serverEvidence.start=await serverState();assert(onePerPlayer(serverEvidence.start),'server socket cardinality mismatch at window start');
  console.log(JSON.stringify({event:'LOCAL_SUSTAIN_START',clients:25,minimumMs:600000,initialLatency:latencyStats(latency.map(x=>x.ms)),requestBudget:budget.evidence(),physicalCounts:countsNow()}));
  budget.advance('sustain');
  const begin=now();assert.equal(diagnostics.beginWindow(),25);windowOpen=true;collectSample('start');journal.append('sustain-start',{atMs:time()});
  while(now()-begin<600000){
   assert(Date.now()<expiresMs-5000,'local test deadline expired');
   assert(budget.healthy(),'browser request admission exceeded budget');
   const info=diagnostics.summarize().physical;collectSample('now');
   assert.equal(info.minimumSimultaneous,25,'physical continuity lost');
   assert.equal(info.saturated,false,'capture coverage lost');
   await delay(Math.min(500,Math.max(0,600000-(now()-begin))));
  }
  physical=diagnostics.finishWindow();windowOpen=false;collectSample('end');assert(physical.strictPass,'strict physical continuity not verified');
  serverEvidence.end=await serverState();assert(onePerPlayer(serverEvidence.end),'server socket cardinality mismatch at window end');
  budget.advance('verification');
  const check=await Promise.all(participants.map(async x=>{const s=await status(x.page,code);diagnostics.record(x.clientId,'snapshot',{source:'runner',revision:s.revision});return s;}));
  assert(check.every(s=>s.code===code&&s.round===1&&s.phase==='paused'&&s.matchId===check[0].matchId),'authoritative room state diverged');
  // Post-window reload and signed-in persistence are separate from continuity.
  await peer.page.reload({waitUntil:'domcontentloaded'});
  await peer.page.locator('.app-shell').waitFor();
  const afterReload=await peer.page.evaluate(async()=>{
   const r=await fetch('/api/me',{cache:'no-store'});if(!r.ok)throw Error('profile unavailable');return (await r.json()).profile.id;
  });
  const persisted=await status(peer.page,code);
  assert(afterReload===peer.profile&&persisted.code===code&&persisted.matchId===check[0].matchId&&persisted.round===1&&persisted.phase==='paused','signed-in state not durable after reload');
  diagnostics.record(peer.clientId,'snapshot',{source:'runner',revision:persisted.revision});
  meta.postWindowReloadVerified=true;
  assert(budget.healthy(),'browser request admission exceeded budget');
  outcome='PASS';
 }catch(error){outcome='FAIL';journal.append('assertion-failed',{atMs:time(),category:'BROWSER_SCENARIO_FAILED'});console.error(JSON.stringify({event:'LOCAL_SCENARIO_FAILED',category:error?.name??'Error',message:String(error?.message??'').slice(0,400)}));throw Error('LOCAL_BROWSER_SCENARIO_FAILED');}
 finally{
  try {
  if(windowOpen){physical=diagnostics.finishWindow();try{collectSample('end');}catch{sampleCoverage=false;}}
  const diagnostic=diagnostics.summarize();
  browserReceipt={binding,meta,outcome,requestBudget:budget.evidence(),physical:physical?{...physical,saturated:physical.saturated||!sampleCoverage}:null,logicalRecovery,latency,latencyPercentiles:latencyStats(latency.map(x=>x.ms)),samples:observed,diagnostic,
   clients:participants.filter(Boolean).map(x=>({clientId:x.clientId,contextId:'context-'+x.clientId})),
   // Keep all diagnostic events in the private local receipt; only events captured
   // while the actual window is open belong to the acceptance disruption list.
   // A deliberate post-window reload is not a sustained-window event, even if
   // its rounded timestamp equals the final sample's timestamp.
   disruptions:windowDisruptions.slice()};
  writeFileSync(resolve(directory,'browser.json'),JSON.stringify({...browserReceipt,browserGate:qualifyBrowser(browserReceipt)},null,2),{mode:0o600,flush:true});
  journal.finish(outcome);
  const gate=qualifyBrowser(browserReceipt);
  console.log('SA_HYBRID_LOCAL_DIAGNOSTIC '+JSON.stringify({scope:'LOCAL_WORKERD_ONLY',outcome,gate,physical:browserReceipt.physical,requestBudget:browserReceipt.requestBudget,sampleCount:observed.length,firstSampleCount:observed[0]?.connected.length??null,lastSampleCount:observed.at(-1)?.connected.length??null,counts:countsNow(),windowFault,windowDisruptionCount:windowDisruptions.length,postWindowReloadVerified:meta.postWindowReloadVerified===true,recovery:logicalRecovery,serverEvidence}));
  } finally {
   await Promise.allSettled(contexts.map(c=>c.close()));await browser?.close();
  }
 }
 const gate=qualifyBrowser(browserReceipt);
 assert(gate.failures.every(k=>k==='PROVIDER_SCOPE'||k==='TELEMETRY_NOT_AVAILABLE'),'local strict browser gate: '+gate.failures.join(','));
 return {scope:'LOCAL_WORKERD_ONLY',browserScenario:'PASS',providerAdmission:'NOT_EVALUATED',productionAdmission:'NOT_EVALUATED',clientCount:browserReceipt.clients.length,physical:browserReceipt.physical,latency:browserReceipt.latencyPercentiles,recovery:browserReceipt.logicalRecovery,postWindowReloadVerified:browserReceipt.meta.postWindowReloadVerified,browserBudget:browserReceipt.requestBudget,serverEvidence,localGate:gate};
}

const {Miniflare,convertV4MiniflareOptions,Response:MFResponse}=await import(pathToFileURL(process.env.SA_MINIFLARE_MODULE).href);
const pw=await import(pathToFileURL(process.env.SA_PLAYWRIGHT_MODULE).href);
const chromium=pw.chromium??pw.default?.chromium;
const files=['.github/arena-hybrid-fixture.mjs','integration/arena-model-fixture.mjs',...readdirSync('worker').filter(p=>p.endsWith('.mjs')).map(p=>'worker/'+p)];
const root=resolve('dist');
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2'};
assert.ok(existsSync(resolve(root,'index.html')),'exact local build missing');
const mf=new Miniflare(convertV4MiniflareOptions({
 host:'127.0.0.1',port:0,https:true,
 modules:files.map(path=>({type:'ESModule',path:resolve(path),contents:readFileSync(path,'utf8')})),modulesRoot:resolve('.'),
 compatibilityDate:'2026-07-30',bindings:{SA_ARENA_MODEL:'1',SA_HYBRID_LOCAL_ONLY:'1'},
 d1Databases:{DB:randomUUID()},d1Persist:false,
 durableObjects:{ROOM_EVENTS:{className:'StationArenaRoomEvents',useSQLite:true}},durableObjectsPersist:false,
 serviceBindings:{ASSETS:async request=>{
  let file=resolve(root,'.'+new URL(request.url).pathname);
  if(file!==root&&!file.startsWith(root+sep))return new MFResponse(null,{status:404});
  if(!existsSync(file)||!statSync(file).isFile())file=resolve(root,'index.html');
  return new MFResponse(readFileSync(file),{headers:{'Content-Type':mime[extname(file)]??'application/octet-stream'}});
 }},
 outboundService:async()=>new MFResponse('External egress denied',{status:403})
}));
try{
 const db=await mf.getD1Database('DB');
 const migrate=async path=>db.batch(migrationStatements(readFileSync(path,'utf8')).map(statement=>db.prepare(statement)));
 for(const name of readdirSync('migrations').filter(x=>x.endsWith('.sql')).sort())await migrate('migrations/'+name);
 await migrate('deployment/arena-match-model.candidate.sql');
 for(let i=0;i<8;i++)await db.prepare('INSERT INTO questions VALUES(?,?,?,?,?,?,?,?,?)').bind('localq'+i,'synthetic',1,JSON.stringify({en:'Synthetic question',el:'Συνθετική ερώτηση'}),JSON.stringify([{id:'a',text:{en:'Option A',el:'Επιλογή Α'}},{id:'b',text:{en:'Option B',el:'Επιλογή Β'}}]),'a',JSON.stringify({en:'Synthetic',el:'Συνθετική'}),'SYNTHETIC',1).run();
 const directory=mkdtempSync(resolve(process.env.RUNNER_TEMP,'arena-local-evidence-'));
 const result=await collectLoopback({mf,chromium,executablePath:process.env.SA_CHROME_PATH,directory,origin:(await mf.ready).origin});
 console.log('SA_HYBRID_LOCAL_RESULT '+JSON.stringify(result));
}finally{await mf.dispose();}
