import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';

const origin='https://station-arena-isolated-4c2ae0.kostasfoskolakis19.workers.dev';
const source='cb2a9bc490eb43695667f4640146b40fbfb7ba95';
const shell=process.env.SA_CHROME_PATH, modulePath=process.env.SA_PLAYWRIGHT_MODULE;
assert(shell && modulePath,'browser runner not configured');
const playwright=await import(pathToFileURL(modulePath).href);
const chromium=playwright.chromium??playwright.default?.chromium;
assert(chromium,'Chromium API export missing');
const browser=await chromium.launch({executablePath:shell,headless:true,args:['--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows']});
if (process.argv.includes('--runner-only')) {
  try {
    await Promise.all(Array.from({length:25},async()=>{const c=await browser.newContext();const p=await c.newPage();await p.goto('about:blank');}));
    console.log(JSON.stringify({status:'RUNNER_READY',independentContexts:25,providerTest:false}));
  } finally {await browser.close();}
  process.exit(0);
}
assert.equal(process.env.SA_APPROVED_RUN,'SA-CORE-SYNTH-20261208-4C2AE0');
assert.equal(process.env.SA_ASSIGNED_SOURCE,source);
const maximumTestRequests=2800;let testRequests=0,unexpected=null,driverExit=0;
const ctxs=[], people=[], activeSockets=new Set();
const exactPath=(socket)=>{try {const u=new URL(socket.url());return u.origin===origin.replace('https:','wss:') && /^\/api\/v8\/arena-lobbies\/[0-9a-f]{24}\/events$/.test(u.pathname);}catch{return false;}};
const button=(p,n)=>p.getByRole('button',{name:n,exact:true});
const heading=(p,n)=>p.getByRole('heading',{name:n,exact:true});
const jsHash='1005e6635d4c72225b5eff5f1433738f3cfa3a6f899183032c119407e2e5ffb6';
function checkBudget(){if(unexpected)throw unexpected;assert(testRequests<=maximumTestRequests,'foreground request cap exceeded');}
async function waitFor(fn,n,ms=12000){const t=Date.now()+ms;while(Date.now()<t){checkBudget();if(await fn())return;await delay(100);}throw Error(n);}
async function enroll(i){
  const c=await browser.newContext({viewport:{width:1280,height:850}});
  ctxs.push(c);
  await c.route('**/*',route=>{
    if(new URL(route.request().url()).origin!==origin)return route.abort();
    if(++testRequests>maximumTestRequests){unexpected=Error('foreground request cap exceeded');return route.abort();}
    return route.continue();
  });
  const p=await c.newPage();p.setDefaultTimeout(20000);
  const own={p,c,open:new Set(),pushes:0,expectedDisconnect:false,observedPushAt:0};
  people[i]=own;
  p.on('pageerror',()=>{if(!own.expectedDisconnect)unexpected=Error('browser application error');});
  p.on('websocket',s=>{
    if(!exactPath(s))return;
    s.on('close',()=>{own.open.delete(s);activeSockets.delete(s);});
    s.on('framereceived',({payload})=>{own.open.add(s);activeSockets.add(s);try{if(JSON.parse(String(payload)).kind==='lobby-dirty'){own.pushes++;own.observedPushAt=performance.now();}}catch{}});
  });
  const pageResponse=await p.goto(origin,{waitUntil:'domcontentloaded'});
  assert.equal(new URL(pageResponse.url()).origin,origin);
  await p.locator('#entry-language').selectOption('el');
  await p.locator('#player-name').fill('Synthetic Arena Verify '+String.fromCharCode(65+i));
  const pending=p.waitForResponse(r=>new URL(r.url()).pathname==='/api/login'&&r.request().method()==='POST');
  await button(p,'Δημιουργία νέου προφίλ').click();
  const response=await pending;assert.equal(response.status(),200,'synthetic registration failed: '+response.status());
  own.id=(await response.json()).profile.id;
  assert(own.id && (await c.cookies(origin)).length,'expected isolated profile session');
  await p.locator('.app-shell').waitFor();
  await p.getByRole('navigation',{name:'Κύρια πλοήγηση',exact:true}).getByRole('button',{name:/^Αρένα/}).click();
  return own;
}
async function snap(p,code){return p.evaluate(async x=>{const r=await fetch('/api/v8/arena-lobbies/'+x,{cache:'no-store'});if(!r.ok)throw Error('snapshot '+r.status);return r.json();},code);}
async function me(p){return p.evaluate(async()=>{const r=await fetch('/api/me',{cache:'no-store'});if(!r.ok)throw Error('profile '+r.status);return (await r.json()).profile.id;});}
const waves=async (offset,end,fn)=>{for(let i=offset;i<end;i+=5)await Promise.all(Array.from({length:Math.min(5,end-i)},(_,n)=>fn(i+n)));};
try {
  console.log(JSON.stringify({status:'WAITING_FOR_STAGING',source}));
  let ready=false;
  for(let i=0;i<50;i++){
    try {const r=await fetch(origin+'/api/health',{redirect:'error',signal:AbortSignal.timeout(3500)});if(r.ok){ready=true;break;}}catch{}
    await delay(8000);
  }
  assert(ready,'staging not available in the bounded wait');
  const index=await fetch(origin+'/',{redirect:'error',signal:AbortSignal.timeout(5000)});assert(index.ok);
  const path=(await index.text()).match(/src="(\/assets\/index-[A-Za-z0-9_-]+\.js)"/)?.[1];assert(path);
  const js=await fetch(origin+path,{redirect:'error',signal:AbortSignal.timeout(5000)});assert(js.ok);
  assert.equal(createHash('sha256').update(Buffer.from(await js.arrayBuffer())).digest('hex'),jsHash,'frozen client asset mismatch');
  const host=await enroll(0);const hp=host.p;
  await button(hp,'Νέο δωμάτιο').click();await hp.locator('.room-code').waitFor();
  const code=(await hp.locator('.room-code').textContent()).trim();assert.match(code,/^[a-f0-9]{24}$/);
  await button(hp,'Μόνιμο δωμάτιο').click();await heading(hp,'Δωμάτιο '+code).waitFor();
  await waitFor(()=>host.open.size>0,'first genuine managed WSS connection');
  console.log(JSON.stringify({status:'SINGLE_BROWSER_WSS',connections:1}));
  await waves(1,25,async i=>{
    const g=await enroll(i);const p=g.p;
    await p.getByLabel('Κωδικός μόνιμου δωματίου',{exact:true}).fill(code);
    await button(p,'Άνοιγμα δωματίου').click();
    await heading(p,'Δωμάτιο '+code).waitFor();
    await button(p,'Είσοδος στο δωμάτιο').click();
    await waitFor(()=>g.open.size>0,'participant WebSocket');
  });
  assert.equal(new Set(people.map(x=>x.id)).size,25);
  const peer=people[24];peer.expectedDisconnect=true;
  const previous=Array.from(peer.open);await peer.c.setOffline(true);
  await delay(1600);await peer.c.setOffline(false);
  await waitFor(()=>Array.from(peer.open).some(s=>!previous.includes(s)),'same browser reconnect',25000);
  peer.expectedDisconnect=false;assert.equal(await me(peer.p),peer.id);assert.equal((await snap(peer.p,code)).code,code);
  await waves(0,25,async i=>{const p=people[i].p;await button(p,'Είμαι έτοιμος/η').click();await button(p,'Έχεις δηλώσει ετοιμότητα').waitFor();});
  const admission=hp.waitForResponse(r=>new URL(r.url()).pathname==='/api/v8/arena-lobbies/'+code+'/rematch'&&r.request().method()==='POST');
  await button(hp,'Έναρξη αγώνα').click();
  const rematch=await admission; assert.equal(rematch.status(),200,'managed match rematch status');
  const canonical=(await rematch.json()).matchId; assert(canonical&&canonical!==code,'managed rematch identity');
  let active;
  await waitFor(async()=>{ active=await snap(hp,code); return active.matchId===canonical; },'managed snapshot caught up after rematch');
  await button(hp,'Άνοιγμα γύρου').waitFor();
  const started=performance.now();const previousPush=people.map(x=>x.pushes);
  const propagated=people.map(async x=>{await heading(x.p,'Γύρος 1').waitFor({timeout:7500});return Math.round(performance.now()-started);});
  await Promise.all([button(hp,'Άνοιγμα γύρου').click(),Promise.all(propagated)]);
  const propagation=(await Promise.all(propagated)).sort((a,b)=>a-b);
  assert(people.slice(1).every((x,i)=>x.pushes>previousPush[i+1]),'browser lobby updates were not delivered by WSS');
  assert(propagation[Math.ceil(propagation.length*.95)-1]<=2000,'managed lobby p95 exceeded 2 s');
  const sustain=Date.now();
  console.log(JSON.stringify({status:'CONCURRENCY_STARTED',independentBrowsers:25,minimumMs:600000}));
  let min=25;
  while(Date.now()-sustain<600000){
    checkBudget();const count=people.filter(x=>x.open.size>0).length;min=Math.min(min,count);
    assert.equal(count,25,'unplanned socket interruption under sustained load');
    await delay(Math.min(1000,Math.max(0,600000-(Date.now()-sustain))));
  }
  await waves(0,25,async i=>{const g=people[i];assert.equal(await me(g.p),g.id);const s=await snap(g.p,code);assert.equal(s.code,code);assert.equal(s.matchId,active.matchId);});
  checkBudget();
  console.log(JSON.stringify({status:'BROWSER_ACCEPTANCE_PASS',totalContexts:people.length,minimumConcurrent:min,sustainedMs:Date.now()-sustain,p95Ms:propagation[Math.ceil(propagation.length*.95)-1],browserRequests:testRequests,reconnect:true,parallelGate:'Cloudflare rollback, provider database and cleanup remain separate'}));
} catch(e) {driverExit=1;console.error(String(e.message).split('\n')[0],String(e.stack??'').match(/arena-bound-live-browser\.mjs:[0-9]+:[0-9]+/)?.[0]??'');}
finally {await Promise.allSettled(ctxs.map(c=>c.close()));await browser.close();}
process.exitCode=driverExit;
