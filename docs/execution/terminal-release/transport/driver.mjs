import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {writeFileSync,appendFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {redeemLiveGrant} from '../operational/two-phase.mjs';
import {createBrowserDiagnostics,attachChromiumPage} from './browser-diagnostics.mjs';
import {openEvidence} from './persist.mjs';
import {latencyStats} from './gate.mjs';
import {qualifyBrowser} from './boundary.mjs';
import {makeBrowserBudget,installBrowserBudgetRoutes} from './browser-budget.mjs';

// Clock brackets use one runner monotonic clock and the browser's own
// monotonic clock. No wall-clock subtraction, extra HTTP, or gate adjustment.
export function roundClockBounds(before,pageTime,after,mark,trigger){
 if(![before,pageTime,after,mark,trigger].every(Number.isFinite)||after<before||mark<pageTime)return null;
 return {lo:Math.round(mark+before-pageTime-trigger),hi:Math.round(mark+after-pageTime-trigger)};
}
const optionalTrace=async task=>{try{return await Promise.race([task(),delay(1500,null,{ref:false})]);}catch{return null;}};
// The hosted CLI owns the exact workflow identity and obtains a live handle
// from the signed, encrypted private DOT handoff. No legacy dispatch grant.
export async function collectAuthorizedBrowserEvidence({liveHandle,chromium,executablePath,directory}){
 const scope=redeemLiveGrant(liveHandle);
 const budget=makeBrowserBudget(scope.staging.browserBudget,scope.expiresMs);
 assert(budget.websocketRequired(),'signed live WebSocket budget missing');
 const origin=scope.staging.origin, pin=scope.release.assetDigest, now=()=>performance.now();
 const journal=openEvidence(directory);
 const raw=resolve(directory,'transport.ndjson');let records=0;
 writeFileSync(raw,'',{flag:'wx',mode:0o600});
 let diagnosticStart=null;
 const diagnostics=createBrowserDiagnostics({clock:()=>{const t=now();diagnosticStart??=t;return t},maxEvents:5000,onEvent(row){
  if(++records>12000)throw Error('bounded incremental transport evidence exceeded');
  appendFileSync(raw,JSON.stringify(row)+'\n',{flush:true});
 }});
 const [short]=new URL(origin).hostname.split('.');
 assert.match(short,/^station-arena-isolated-[a-f0-9]{6,16}$/);
 const meta={mode:'isolated_cloudflare_browser',browser:'chromium',browserVersion:null,source:scope.release.appSource,driverSha:scope.run.head,providerTelemetry:'NOT_AVAILABLE'};
 let browser,outcome='INCOMPLETE',windowOpen=false,physical=null,latency=[],logicalRecovery=[],latencyFailed=false;
 const contexts=[],participants=[], observed=[];
 const samplesPath=resolve(directory,'physical-samples.ndjson');writeFileSync(samplesPath,'',{flag:'wx',mode:0o600});
 let sampleCoverage=true;
 const collectSample=edge=>{const sample=diagnostics.samplePhysical(edge);if(observed.length>=1500){sampleCoverage=false;throw Error('physical samples bounded limit');}
 observed.push(sample);try{appendFileSync(samplesPath,JSON.stringify(sample)+'\n',{flush:true});}catch{sampleCoverage=false;throw Error('physical evidence write failed');}};
 const binding={transaction:scope.transaction,source:scope.release.appSource,stagingVersion:scope.staging.versionId};
 let browserReceipt,roundTrace=null,traceCode=null,traceTrigger=null;
 const stamp=()=>Math.round(now()-traceTrigger);
 const tracePath=r=>{if(traceTrigger===null)return null;const u=new URL(r.url());if(u.origin!==origin)return null;const path='/api/v8/arena-lobbies/'+traceCode;return u.pathname===path&&r.method()==='GET'?'snapshot':u.pathname===path+'/round'&&r.method()==='POST'?'round':u.pathname===path+'/presence'&&r.method()==='POST'?'presence':null;};
 const time=()=>Math.round(now());
 const bounded=()=>budget.take();
 const probe=async path=>{bounded();return fetch(origin+path,{redirect:'error',signal:AbortSignal.timeout(8000)});};
 const allowed=new Set(['register/prepare','login','rooms/create']);
 const button=(p,name)=>p.getByRole('button',{name,exact:true});
 const headline=(p,name)=>p.getByRole('heading',{name,exact:true});
 const wait=async(pred,name,ms=20000)=>{const end=now()+ms;while(now()<end){if(await pred())return;await delay(100);}throw Error(name);};
 async function enroll(i){
  const c=await browser.newContext({viewport:{width:1280,height:850},serviceWorkers:'block'}),clientId=diagnostics.ids[i];
  contexts.push(c);
  await installBrowserBudgetRoutes(c,{budget,clientId,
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
  const data={context:c,page:p,clientId,profile:null,opened:new Set(),pushes:0,trace:{frames:[],requests:[],truncated:false}};participants[i]=data;
  p.on('request',r=>{const kind=tracePath(r);if(!kind)return;const q=data.trace;if(q.requests.length>=16){q.truncated=true;return;}q.requests.push({request:r,kind,startMs:stamp(),headersMs:null,endMs:null,status:null});});
  p.on('response',r=>{if(traceTrigger===null)return;const q=data.trace.requests.find(x=>x.request===r.request());if(q){q.headersMs=stamp();q.status=r.status();}});
  p.on('requestfinished',r=>{if(traceTrigger===null)return;const q=data.trace.requests.find(x=>x.request===r);if(q)q.endMs=stamp();});
  p.on('websocket',socket=>{
   const u=new URL(socket.url());if(u.origin!==origin.replace('https:','wss:')||!/^\/api\/v8\/arena-lobbies\/[a-f0-9]{24}\/events$/.test(u.pathname))return;
   socket.on('framereceived',({payload})=>{data.opened.add(socket);if(typeof payload==='string'&&payload.length<4096){try{if(JSON.parse(payload).kind==='lobby-dirty'){data.pushes++;if(traceTrigger!==null){if(data.trace.frames.length<16)data.trace.frames.push(stamp());else data.trace.truncated=true;}}}catch{}}});socket.on('close',()=>data.opened.delete(socket));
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
  browser=await chromium.launch({executablePath,headless:true,args:['--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE '+new URL(origin).hostname,'--disable-background-timer-throttling','--disable-renderer-backgrounding']});
  meta.browserVersion=browser.version();
  browser.on('disconnected',()=>{if(outcome==='INCOMPLETE')journal.append('process-stop',{atMs:time(),category:'BROWSER_TERMINATED'})});
  // Only after verified receipt. This is safe liveness confirmation on the
  // signed stub; DOT verifies actual ingress setting independently.
  await wait(async()=>{try{return (await probe('/api/health')).ok;}catch{return false;}},'admitted staging route did not become ready',25000);
  const index=await probe('/');assert(index.ok);
  const entry=(await index.text()).match(/src="(\/assets\/index-[A-Za-z0-9_-]+\.js)"/)?.[1];assert(entry);
  const asset=await probe(entry);assert(asset.ok);assert.equal(createHash('sha256').update(Buffer.from(await asset.arrayBuffer())).digest('hex'),pin);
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
  const peer=participants[24], old=[...peer.opened];
  diagnostics.record(peer.clientId,'recovering',{source:'runner'});const recovering=now();
  await peer.context.setOffline(true);await delay(1600);await peer.context.setOffline(false);
  await wait(()=>[...peer.opened].some(s=>!old.includes(s)),'expected reconnect timeout');
  const current=await status(peer.page,code);assert.equal(current.code,code);
  const me=await peer.page.evaluate(async()=>{const r=await fetch('/api/me',{cache:'no-store'});return (await r.json()).profile.id;});assert.equal(me,peer.profile);
  diagnostics.record(peer.clientId,'snapshot',{source:'runner',revision:current.revision});diagnostics.record(peer.clientId,'recovered',{source:'runner'});
  logicalRecovery=[{clientId:peer.clientId,durationMs:Math.round(now()-recovering),exactState:true}];
  for(let i=0;i<25;i+=5)await Promise.all(participants.slice(i,i+5).map(async x=>{await button(x.page,'Είμαι έτοιμος/η').click();await button(x.page,'Έχεις δηλώσει ετοιμότητα').waitFor();}));
  await button(p,'Έναρξη αγώνα').click();await button(p,'Άνοιγμα γύρου').waitFor();
  // One passive DOM observer per page; calibration is independent of the original locator gate.
  const clocks=await Promise.all(participants.map(x=>optionalTrace(async()=>{
   const before=now();const pageTime=await x.page.evaluate(()=>{
    const state={dom:null,click:null};
    const click=e=>{if(e.target instanceof Element&&e.target.closest('button')?.textContent?.trim()==='Άνοιγμα γύρου')state.click??=performance.now();};
    const observer=new MutationObserver(()=>{if(state.dom===null&&[...document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role=heading]')].some(e=>e.textContent?.trim()==='Γύρος 1'))state.dom=performance.now();});
    observer.observe(document.documentElement,{subtree:true,childList:true,characterData:true});document.addEventListener('click',click,true);
    window.__saRoundTrace=()=>{observer.disconnect();document.removeEventListener('click',click,true);return state;};return performance.now();
   });return {before,pageTime,after:now()};
  })));
  const counts=participants.map(x=>x.pushes);
  traceCode=code;const trigger=now();traceTrigger=trigger;
  const samples=participants.map(x=>headline(x.page,'Γύρος 1').waitFor({timeout:7500}).then(()=>{
   const ms=Math.round(now()-trigger),sample={clientId:x.clientId,ms};latency.push(sample);journal.append('latency',{...sample,atMs:time()});
  }));
  await Promise.all([button(p,'Άνοιγμα γύρου').click(),...samples]);
  traceTrigger=null;
  const observedClocks=await Promise.all(participants.map(x=>optionalTrace(()=>x.page.evaluate(()=>window.__saRoundTrace?.()??null))));
  const timing=participants.map((x,i)=>{const c=clocks[i],m=observedClocks[i],bound=v=>c&&Number.isFinite(v)?roundClockBounds(c.before,c.pageTime,c.after,v,trigger):null;return {clientId:x.clientId,clockBracketMs:c?Math.round(c.after-c.before):null,dom:bound(m?.dom),hostClick:bound(m?.click),frames:x.trace.frames,requests:x.trace.requests.map(({request,...r})=>r),truncated:x.trace.truncated};});
  roundTrace={schema:1,triggerRunnerMs:Math.round(trigger),transportOriginRunnerMs:Math.round(diagnosticStart),status:timing.every(x=>x.dom&&!x.truncated)?'OBSERVED':'PARTIAL',serverCommit:'NOT_DIRECTLY_OBSERVED',clients:timing};
  assert.equal(latency.length,25);
  const initialLatency=latencyStats(latency.map(x=>x.ms));assert(initialLatency,'latency samples invalid');
  latencyFailed=initialLatency.p95Ms>2000;
  if(latencyFailed)journal.append('observation',{atMs:time(),category:'LATENCY_THRESHOLD_FAILED'});
  // Latency alone is not a security or continuity failure. Collect the rest
  // only while the same admitted browser budget, state and deadline hold.
  assert(participants.slice(1).every((x,i)=>x.pushes>counts[i+1]),'expected invalidation frames not observed');
  await wait(()=>diagnostics.summarize().logical.clients.every(x=>x.verifiedHandshakes>=1),'independent handshake observations incomplete',5000);
  assert(Date.now()+600000+5000<scope.expiresMs&&budget.healthy(),'insufficient authorized sustain window or request budget');
  budget.advance('sustain');
  const begin=now();assert.equal(diagnostics.beginWindow(),25);windowOpen=true;collectSample('start');journal.append('sustain-start',{atMs:time()});
  while(now()-begin<600000){
   assert(Date.now()<scope.expiresMs-5000,'permit expired');
   assert(budget.healthy(),'browser request admission exceeded budget');
   const info=diagnostics.summarize().physical;collectSample('now');
   assert.equal(info.minimumSimultaneous,25,'physical continuity lost');
   assert.equal(info.saturated,false,'capture coverage lost');
   await delay(Math.min(500,Math.max(0,600000-(now()-begin))));
  }
  physical=diagnostics.finishWindow();windowOpen=false;collectSample('end');assert(physical.strictPass,'strict physical continuity not verified');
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
  outcome=latencyFailed?'LATENCY_FAILED':'PASS';
 }catch(error){outcome='FAIL';journal.append('assertion-failed',{atMs:time(),category:'BROWSER_SCENARIO_FAILED'});throw Error('BROWSER_SCENARIO_FAILED; see sanitized diagnostic receipt');}
 finally{
  budget.stop();
  try {
  if(windowOpen){physical=diagnostics.finishWindow();try{collectSample('end');}catch{sampleCoverage=false;}}
  const diagnostic=diagnostics.summarize();
  browserReceipt={binding,meta,outcome,roundTrace,requestBudget:budget.evidence(),physical:physical?{...physical,saturated:physical.saturated||!sampleCoverage}:null,logicalRecovery,latency,latencyPercentiles:latencyStats(latency.map(x=>x.ms)),samples:observed,diagnostic,
   clients:participants.filter(Boolean).map(x=>({clientId:x.clientId,contextId:'context-'+x.clientId})),
   disruptions:diagnostic.events.filter(x=>x.event==='close'&&x.source==='physical'&&x.channel==='lobby').map(x=>({kind:'socket_close',atMs:x.tMs}))};
  writeFileSync(resolve(directory,'browser.json'),JSON.stringify({...browserReceipt,browserGate:qualifyBrowser(browserReceipt)},null,2),{mode:0o600,flush:true});
  journal.finish(outcome==='LATENCY_FAILED'?'FAIL':outcome);
  } finally {
   await Promise.allSettled(contexts.map(c=>c.close()));await browser?.close();
  }
 }
 return {browserScenario:outcome,receipt:browserReceipt,providerAdmission:'NOT_EVALUATED'};
}
