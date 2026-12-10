// Actual React build + managed candidate gateway + isolated Workerd D1 and DO.
// All deadline acceleration is inside the ephemeral database, not an app endpoint.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync,readdirSync,existsSync,statSync} from 'node:fs';
import {resolve,extname,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {migrationStatements} from './v7-migrations.mjs';

const {Miniflare,convertV4MiniflareOptions,Response:MFResponse}=await import(pathToFileURL(process.env.SA_MINIFLARE_MODULE).href);
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const files=['integration/arena-model-fixture.mjs',...readdirSync('worker').filter(p=>p.endsWith('.mjs')).map(p=>'worker/'+p)];
const root=resolve('dist');
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2'};
assert.ok(existsSync(resolve(root,'index.html')),'Build the actual React app before running this suite');
const button=(page,name)=>page.getByRole('button',{name,exact:true});
const heading=(page,name)=>page.getByRole('heading',{name,exact:true});
async function waitFor(get,label){
 for(let attempt=0;attempt<80;attempt++){const result=await get();if(result)return result;await delay(100);}
 assert.fail('Timed out waiting for '+label);
}
async function navigateArena(page,english){
 const mobile=page.viewportSize().width<=760;
 const nav=english?(mobile?'Mobile navigation':'Primary navigation'):(mobile?'Πλοήγηση κινητού':'Κύρια πλοήγηση');
 await page.getByRole('navigation',{name:nav,exact:true}).getByRole('button',{name:english?/^Arena/:/^Αρένα/}).click();
}
async function register(page,origin,english,displayName){
 await page.goto(origin);
 await page.locator('#entry-language').selectOption(english?'en':'el');
 await page.locator('#player-name').fill(displayName);
 const logged=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/login'&&r.request().method()==='POST');
 await button(page,english?'Create new profile':'Δημιουργία νέου προφίλ').click();
 assert.equal((await logged).status(),200);
 await page.locator('.app-shell').waitFor();
}

const stats=v=>{const a=[...v].sort((a,b)=>a-b);return {n:a.length,min:a[0],p50:a[Math.ceil(a.length*.5)-1],p95:a[Math.ceil(a.length*.95)-1],max:a.at(-1)}};
const round=x=>Math.round(x*100)/100;
async function testBrowser(label,extraArgs=[]){
 const mf=new Miniflare(convertV4MiniflareOptions({
  host:'127.0.0.1',port:0,https:true,
  modules:files.map(path=>({type:'ESModule',path:resolve(path),contents:readFileSync(path,'utf8')})),modulesRoot:resolve('.'),
  compatibilityDate:'2026-07-30',bindings:{SA_ARENA_MODEL:'1',SA_MEASURE_MANAGED:'1'},
  d1Databases:{DB:randomUUID()},d1Persist:false,
  durableObjects:{ROOM_EVENTS:{className:'StationArenaRoomEvents',useSQLite:true}},durableObjectsPersist:false,
  serviceBindings:{ASSETS:async request=>{
   const pathname=new URL(request.url).pathname;
   let file=resolve(root,'.'+pathname);
   if(file!==root&&!file.startsWith(root+sep))return new MFResponse(null,{status:404});
   if(!existsSync(file)||!statSync(file).isFile())file=resolve(root,'index.html');
   return new MFResponse(readFileSync(file),{headers:{'Content-Type':mime[extname(file)]??'application/octet-stream'}});
  }}
 }));
 let browser;
 try{
  const db=await mf.getD1Database('DB'),run=(sql,...args)=>db.prepare(sql).bind(...args).run();
  const first=(sql,...args)=>db.prepare(sql).bind(...args).first();
  const migrate=async path=>db.batch(migrationStatements(readFileSync(path,'utf8')).map(statement=>db.prepare(statement)));
  for(const name of readdirSync('migrations').filter(x=>x.endsWith('.sql')).sort())await migrate('migrations/'+name);
  await migrate('deployment/arena-match-model.candidate.sql');
  for(let i=0;i<6;i++)await run('INSERT INTO questions VALUES(?,?,?,?,?,?,?,?,?)','testq'+i,'synthetic',1,JSON.stringify({en:'Synthetic question',el:'Συνθετική ερώτηση'}),JSON.stringify([{id:'a',text:{en:'Option A',el:'Επιλογή Α'}},{id:'b',text:{en:'Option B',el:'Επιλογή Β'}}]),'a',JSON.stringify({en:'Synthetic',el:'Συνθετική'}),'SYNTHETIC',1);

  browser=await chromium.launch({executablePath:process.env.SA_CHROME_PATH,headless:true,args:['--no-proxy-server','--disable-background-timer-throttling','--disable-renderer-backgrounding',...extraArgs]});
  const origin=(await mf.ready).origin,people=[];
  let armed=false,trigger=0,code='',requests=0;
  async function enroll(i){
   const context=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:1280,height:850},serviceWorkers:'block'});
   await context.route('**/*',route=>{if(new URL(route.request().url()).origin!==origin)return route.abort();requests++;return route.continue();});
   const page=await context.newPage(),data={page,context,id:i,open:new Set(),pushes:0,events:[],http:[],responses:[]};people[i]=data;
   page.on('websocket',s=>{if(!/\/arena-lobbies\/[0-9a-f]{24}\/events$/.test(s.url()))return;
    s.on('framereceived',({payload})=>{try{if(JSON.parse(String(payload)).kind==='lobby-dirty'){data.open.add(s);data.pushes++;if(armed)data.events.push({kind:'ws-runner',at:performance.now()});}}catch{}});s.on('close',()=>data.open.delete(s));});
   page.on('request',r=>{if(armed&&new URL(r.url()).pathname.startsWith('/api/v8/arena-lobbies/'+code))data.http.push({request:r,at:performance.now(),method:r.method(),kind:new URL(r.url()).pathname.endsWith('/round')?'round':new URL(r.url()).pathname.endsWith('/presence')?'presence':'snapshot'});});
   page.on('response',r=>{if(armed){const h=data.http.find(x=>x.request===r.request());if(h){h.headers=performance.now();h.status=r.status();data.responses.push({h,r});}}});
   page.on('requestfinished',r=>{const h=data.http.find(x=>x.request===r);if(h)h.finished=performance.now();});
   await page.addInitScript(()=>{
    window.__saTrace={armed:false,marks:[]};
    const mark=(kind)=>{const t=window.__saTrace;if(t.armed&&t.marks.length<100)t.marks.push({kind,t:performance.now()});};
    const WS=window.WebSocket;
    window.WebSocket=new Proxy(WS,{construct(target,args){const ws=Reflect.construct(target,args);if(String(args[0]).includes('/arena-lobbies/'))ws.addEventListener('message',e=>{try{if(JSON.parse(e.data).kind==='lobby-dirty')mark('ws-page');}catch{}});return ws;}});
    const oldFetch=window.fetch;window.fetch=async function(...args){const u=new URL(typeof args[0]==='string'?args[0]:args[0].url,location.href);
     const snap=/\/api\/v8\/arena-lobbies\/[0-9a-f]{24}$/.test(u.pathname),round=u.pathname.endsWith('/round');
     if(snap||round)mark(snap?'snapshot-start':'round-start');
     const r=await oldFetch.apply(this,args);if(snap||round){mark(snap?'snapshot-headers':'round-headers');const json=r.json.bind(r);r.json=async()=>{const v=await json();mark(snap?'snapshot-parsed':'round-parsed');return v;};}return r;
    };
    document.addEventListener('click',e=>{if(e.target instanceof Element&&e.target.closest('button')?.textContent?.trim()==='Άνοιγμα γύρου')mark('host-click');},true);
    function observe(){new MutationObserver(()=>{const t=window.__saTrace;if(t.armed&&!t.marks.some(x=>x.kind==='dom-round')&&[...document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role=heading]')].some(e=>e.textContent?.trim()==='Γύρος 1'))mark('dom-round');}).observe(document.documentElement,{subtree:true,childList:true,characterData:true});}
    if(document.documentElement)observe();else document.addEventListener('DOMContentLoaded',observe,{once:true});
   });
   await register(page,origin,false,'Synthetic Arena Verify '+String.fromCharCode(65+i));await navigateArena(page,false);
   return data;
  }
  const waves=async(start,end,fn)=>{for(let i=start;i<end;i+=5)await Promise.all(Array.from({length:Math.min(5,end-i)},(_,n)=>fn(i+n)));};
  const host=await enroll(0),p=host.page;
  await button(p,'Νέο δωμάτιο').click();await p.locator('.room-code').waitFor();
  code=(await p.locator('.room-code').textContent()).trim();assert.match(code,/^[a-f0-9]{24}$/);
  await button(p,'Μόνιμο δωμάτιο').click();await heading(p,'Δωμάτιο '+code).waitFor();await waitFor(()=>host.open.size,'host ws');
  await waves(1,25,async i=>{const x=await enroll(i);await x.page.getByLabel('Κωδικός μόνιμου δωματίου',{exact:true}).fill(code);await button(x.page,'Άνοιγμα δωματίου').click();await heading(x.page,'Δωμάτιο '+code).waitFor();await button(x.page,'Είσοδος στο δωμάτιο').click();await waitFor(()=>x.open.size,'guest ws');});
  const peer=people[24],old=[...peer.open];await peer.context.setOffline(true);await delay(1600);await peer.context.setOffline(false);await waitFor(()=>[...peer.open].some(s=>!old.includes(s)),'reconnect');
  await waves(0,25,async i=>{const x=people[i];await button(x.page,'Είμαι έτοιμος/η').click();await button(x.page,'Έχεις δηλώσει ετοιμότητα').waitFor();});
  await button(p,'Έναρξη αγώνα').click();await button(p,'Άνοιγμα γύρου').waitFor();
  // Calibrate each page monotonic clock using bracketed runner timestamps.
  // Choose the narrowest of 3 samples. No cross-clock point subtraction without uncertainty.
  for(const x of people){x.calibration=[];for(let i=0;i<3;i++){const a=performance.now(),b=await x.page.evaluate(()=>performance.now()),z=performance.now();x.calibration.push({lo:a-b,hi:z-b});}x.cal=x.calibration.sort((a,b)=>(a.hi-a.lo)-(b.hi-b.lo))[0];}
  await Promise.all(people.map(x=>x.page.evaluate(()=>{window.__saTrace.marks=[];window.__saTrace.armed=true;})));
  const doBefore=await (await mf.dispatchFetch(origin+'/__synthetic-measure/lobby/'+code)).json();
  const before=people.map(x=>x.pushes);
  armed=true;trigger=performance.now();
  // Identical latency definition and locator observation as the live driver.
  const samples=people.map(x=>heading(x.page,'Γύρος 1').waitFor({timeout:7500}).then(()=>{x.observed=performance.now();return Math.round(x.observed-trigger);}));
  const [_,latency]=await Promise.all([button(p,'Άνοιγμα γύρου').click(),Promise.all(samples)]);
  await delay(Math.max(0,2500-(performance.now()-trigger)));
  armed=false;
  assert.equal(people.length,25);assert(people.slice(1).every((x,i)=>x.pushes>before[i+1]));
  const rows=[];
  for(const x of people){
   const marks=await x.page.evaluate(()=>{window.__saTrace.armed=false;return window.__saTrace.marks;});
   const dom=marks.find(m=>m.kind==='dom-round');assert(dom,'DOM commit marker missing');
   const convert=m=>({kind:m.kind,lo:round(m.t+x.cal.lo-trigger),hi:round(m.t+x.cal.hi-trigger)});
   const http=[];for(const {h,r} of x.responses){if(h.at-trigger>=2500)continue;let server=null,revision=null;try{const s=await r.headerValue('x-test-gateway-db');if(s)server=JSON.parse(s);if(h.kind==='snapshot'&&r.ok()){const v=await r.json();if(Number.isSafeInteger(v?.revision))revision=v.revision;}}catch{}http.push({kind:h.kind,method:h.method,start:round(h.at-trigger),headers:round(h.headers-trigger),finished:h.finished===undefined?null:round(h.finished-trigger),status:h.status,revision,server});}assert.equal(http.length,x.http.filter(h=>h.at-trigger<2500).length,'operation HTTP capture incomplete');
   rows.push({client:x.id,calibrationWidth:round(x.cal.hi-x.cal.lo),locatorMs:Math.round(x.observed-trigger),dom:convert(dom),locatorMinusDom:{lo:round(x.observed-dom.t-x.cal.hi),hi:round(x.observed-dom.t-x.cal.lo)},marks:marks.map(convert),ws:x.events.map(e=>round(e.at-trigger)),http});
  }
  const doStats=await (await mf.dispatchFetch(origin+'/__synthetic-measure/lobby/'+code)).json();
  const all=rows.flatMap(r=>r.http),snapshot=all.filter(h=>h.kind==='snapshot');
  assert(all.every(h=>h.status===200&&h.server&&h.server.incomplete===0),'operation D1 capture incomplete');
  assert(snapshot.every(h=>Number.isSafeInteger(h.revision)),'snapshot revision missing');
  const dup=rows.reduce((n,r)=>{const a=r.http.filter(h=>h.kind==='snapshot').map(h=>h.revision);return n+a.length-new Set(a).size;},0);
  const operation={windowMs:2500,http:all.length,snapshots:snapshot.length,duplicateSnapshotRevisions:dup,d1Reads:all.reduce((n,h)=>n+h.server.read,0),d1Writes:all.reduce((n,h)=>n+h.server.written,0),doReads:doStats.d1.read-doBefore.d1.read,doWrites:doStats.d1.written-doBefore.d1.written,doFlush:doStats.flushLobby-doBefore.flushLobby};
  console.log('LATENCY_TRACE '+JSON.stringify({label,engine:browser.version(),clients:25,requests,operation,latency:stats(latency),domLo:stats(rows.map(r=>r.dom.lo)),domHi:stats(rows.map(r=>r.dom.hi)),observationGapLo:stats(rows.map(r=>r.locatorMinusDom.lo)),observationGapHi:stats(rows.map(r=>r.locatorMinusDom.hi)),doStats,rows}));
  // A separate controlled observation-only probe, no change to the actual acceptance measure.
  // Insert a test heading after a browser timer; compare same locator to calibrated DOM.
  await Promise.all(people.map(x=>x.page.evaluate(()=>{window.__saTrace.control=null;})));
  const t=performance.now(),controls=people.map(x=>heading(x.page,'Synthetic timing marker').waitFor({timeout:7500}).then(()=>performance.now()));
  await Promise.all(people.map(x=>x.page.evaluate(()=>setTimeout(()=>{const h=document.createElement('h2');h.textContent='Synthetic timing marker';document.body.appendChild(h);window.__saTrace.control=performance.now();},1400))));
  const observations=await Promise.all(controls),controlRows=[];
  for(const x of people){const v=await x.page.evaluate(()=>window.__saTrace.control);controlRows.push({client:x.id,locatorMs:round(observations[x.id]-t),domLo:round(v+x.cal.lo-t),domHi:round(v+x.cal.hi-t),gapLo:round(observations[x.id]-v-x.cal.hi),gapHi:round(observations[x.id]-v-x.cal.lo)});}
  console.log('OBSERVATION_CONTROL '+JSON.stringify({label,rows:controlRows,gapLo:stats(controlRows.map(x=>x.gapLo)),gapHi:stats(controlRows.map(x=>x.gapHi))}));
 }finally{await browser?.close();await mf.dispose();}
}
await testBrowser(process.argv[2]??'baseline');
