import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync,statSync} from 'node:fs';
import {createServer} from 'node:https';
import {createServer as createLoopbackServer} from 'node:http';
import {Readable} from 'node:stream';
import {resolve,extname,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import worker from '../worker/index.mjs';
import {openRegistrationApi,OPEN_MARKER} from '../worker/v82-open.mjs';
import {v8Api} from '../worker/v8-api.mjs';
import {v8Personal} from '../worker/v8-personal.mjs';
import {v8Team} from '../worker/v8-team.mjs';
import {v8Legacy} from '../worker/v8-legacy.mjs';
import {v8Activity} from '../worker/v8-activity.mjs';

const {chromium,webkit}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const root=resolve('dist');
const tls={key:readFileSync(process.env.SA_TEST_TLS_KEY),cert:readFileSync(process.env.SA_TEST_TLS_CERT)};
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2','.webmanifest':'application/manifest+json'};
function adapter(sqlite){
  function statement(sql,args=[]){return {bind:(...p)=>statement(sql,p),first:async()=>sqlite.prepare(sql).get(...args)??null,all:async()=>({results:sqlite.prepare(sql).all(...args)}),run:async()=>({meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}}),execute:()=>sqlite.prepare(sql).run(...args)}}
  return {prepare:sql=>statement(sql),batch:async stmts=>{sqlite.exec('BEGIN');try{const result=stmts.map(s=>s.execute());sqlite.exec('COMMIT');return result}catch(e){sqlite.exec('ROLLBACK');throw e}}};
}
async function fixture(){
  const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys=ON');
  for(const name of readdirSync('migrations').filter(x=>x.endsWith('.sql')).sort())db.exec(readFileSync('migrations/'+name,'utf8'));
  for(let i=0;i<8;i++){const t={el:'Synthetic question '+i,en:'Synthetic question '+i};const opts=[{id:'a',text:{el:'A',en:'A'}},{id:'b',text:{el:'B',en:'B'}}];db.prepare('INSERT INTO questions VALUES(?,?,?,?,?,?,?,?,?)').run('q'+i,'reservations',1,JSON.stringify(t),JSON.stringify(opts),'a',JSON.stringify({el:'Synthetic explanation',en:'Synthetic explanation'}),'SYNTHETIC',1);}
  const env={DB:adapter(db),SA_OPEN_SESSION_MARKER:OPEN_MARKER,ASSETS:{async fetch(req){let pathname=decodeURIComponent(new URL(req.url).pathname);/* Authenticated fault-injection fixture deliberately has no service worker. Actual SW lifecycle is tested separately on trustworthy loopback. */if(pathname==='/sa-offline-sw.js')return new Response('Not found',{status:404});let file=resolve(root,'.'+pathname);if(file!==root&&!file.startsWith(root+sep))return new Response('Forbidden',{status:403});try{if(!statSync(file).isFile())file=resolve(root,'index.html')}catch{if(extname(file))return new Response('Not found',{status:404});file=resolve(root,'index.html')}return new Response(readFileSync(file),{headers:{'Content-Type':mime[extname(file)]||'application/octet-stream'}})}}};
  const server=createServer(tls,async(req,res)=>{try{const r=new Request('https://'+req.headers.host+req.url,{method:req.method,headers:req.headers,...(req.method==='POST'?{body:Readable.toWeb(req),duplex:'half'}:{})});const result=(await openRegistrationApi(r,env,'synthetic'))??(await v8Api(r,env,OPEN_MARKER))??(await v8Personal(r,env))??(await v8Team(r,env,OPEN_MARKER))??(await v8Legacy(r,env))??(await v8Activity(r,env))??await worker.fetch(r,env);const headers=Object.fromEntries(result.headers);if(result.headers.has('set-cookie'))headers['set-cookie']=result.headers.getSetCookie();res.writeHead(result.status,headers);res.end(Buffer.from(await result.arrayBuffer()));}catch(e){res.writeHead(500);res.end('Test server failure');console.error(e)}});
  await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok)});
  return {db,server,url:'https://127.0.0.1:'+server.address().port};
}
// Loopback HTTP is a potentially trustworthy origin in browsers. No authentication,
// production data or TLS exceptions are used for the service-worker lifecycle fixture.
async function checkPwaLifecycle(browser,name){
  let version=1,offline=false,rollback=false,posts=0;
  const workerBytes=readFileSync(resolve(root,'sa-offline-sw.js'),'utf8');
  assert.match(workerBytes,/offline-v7-1/);
  const server=createLoopbackServer((req,res)=>{
    const u=new URL(req.url,'http://127.0.0.1');
    const send=(status,type,body)=>{res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store'});res.end(body)};
    if(offline){req.socket.destroy();return}
    if(u.pathname==='/api/me')return send(401,'application/json','{"error":"Not authenticated"}');
    if(u.pathname==='/api/pwa-probe'){
      if(req.method==='POST')posts++;
      return send(200,'application/json','{"syntheticPrivate":"never-cache-this"}');
    }
    if(u.pathname==='/sa-offline-sw.js'){
      if(rollback)return send(404,'text/plain','Not found');
      return send(200,'text/javascript',workerBytes.replace('offline-v7-1','offline-v7-'+version));
    }
    if(rollback&&u.pathname==='/')return send(200,'text/html','<!doctype html><title>Rollback fixture</title><h1>V6 rollback fixture</h1>');
    const file=resolve(root,'.'+u.pathname);
    if(file!==root&&!file.startsWith(root+sep))return send(403,'text/plain','Forbidden');
    try{const p=statSync(file).isFile()?file:resolve(root,'index.html');send(200,mime[extname(p)]||'application/octet-stream',readFileSync(p))}
    catch{return send(404,'text/plain','Not found')}
  });
  await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok)});
  const url='http://127.0.0.1:'+server.address().port+'/';
  const ctx=await browser.newContext({viewport:{width:375,height:844},serviceWorkers:'allow'});
  try{
    let page=await ctx.newPage();page.setDefaultTimeout(20000);
    await page.goto(url);await page.locator('#player-name').waitFor();
    assert.equal(await page.evaluate(()=>window.isSecureContext&&'serviceWorker' in navigator),true,name+' loopback secure context');
    await page.waitForFunction(async()=>!!(await navigator.serviceWorker.getRegistration('/'))?.active);
    // A fresh navigation, rather than a hard reload, establishes real control.
    await page.close();page=await ctx.newPage();page.setDefaultTimeout(20000);
    await page.goto(url);await page.locator('#player-name').waitFor();
    await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
    const cacheState=()=>page.evaluate(async()=>{const out={};for(const k of await caches.keys())if(k.startsWith('station-arena-new:offline-'))out[k]=(await (await caches.open(k)).keys()).map(r=>new URL(r.url).pathname).sort();return out});
    assert.deepEqual(await cacheState(),{'station-arena-new:offline-v7-1':['/offline.html']});
    assert.equal(await page.evaluate(async()=>(await (await fetch('/api/pwa-probe')).json()).syntheticPrivate),'never-cache-this');
    assert.equal(await page.evaluate(async()=>(await fetch('/api/pwa-probe',{method:'POST',body:'synthetic'})).status),200);
    assert.equal(posts,1);
    offline=true;
    assert.equal(await page.evaluate(async()=>{try{await fetch('/api/pwa-probe',{method:'POST',body:'offline'});return false}catch{return true}}),true);
    await page.goto(url);await page.getByRole('heading',{name:'Εκτός σύνδεσης / Offline'}).waitFor();
    assert.equal(await page.locator('.app-shell').count(),0);
    offline=false;
    await page.goto(url);await page.locator('#player-name').waitFor();assert.equal(posts,1);
    assert.deepEqual(await cacheState(),{'station-arena-new:offline-v7-1':['/offline.html']});
    // A byte-changed candidate must wait while a controlled page remains open.
    version=2;
    await page.evaluate(async()=>{const reg=await navigator.serviceWorker.getRegistration('/');await reg.update()});
    await page.waitForFunction(async()=>!!(await navigator.serviceWorker.getRegistration('/'))?.waiting);
    assert.equal(await page.locator('#player-name').count(),1);
    await page.close();page=await ctx.newPage();page.setDefaultTimeout(20000);
    await page.goto(url);await page.locator('#player-name').waitFor();
    await page.waitForFunction(async()=>{const ks=await caches.keys();return ks.includes('station-arena-new:offline-v7-2')&&!ks.includes('station-arena-new:offline-v7-1')});
    assert.deepEqual(await cacheState(),{'station-arena-new:offline-v7-2':['/offline.html']});
    rollback=true;await page.goto(url);await page.getByRole('heading',{name:'V6 rollback fixture'}).waitFor();
    assert.equal(await page.evaluate(async()=>(await fetch('/api/pwa-probe')).status),200);
    assert.deepEqual(await cacheState(),{'station-arena-new:offline-v7-2':['/offline.html']});
    console.log(JSON.stringify({browser:name,scenario:'v7-pwa-lifecycle',result:'PASS',actualController:true,offlinePublicOnly:true,privateCacheAbsent:true,mutationReplay:false,updateWaiting:true,oldCacheRetired:true,rollbackNetworkFirst:true,qualification:'secure loopback browser lifecycle; synthetic rollback HTML, not provider deployment'}));
  }finally{offline=false;await ctx.close();server.closeAllConnections();await new Promise(ok=>server.close(ok))}
}
const widths=[320,375,390,430,768,1024,1440,1920];
async function noOverflow(page,label){
  const v=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));
  assert.ok(v.scroll<=v.width+1,label+' horizontal overflow '+JSON.stringify(v));
}
async function responsive(page,label){for(const width of widths){await page.setViewportSize({width,height:900});await noOverflow(page,label+' '+width)}}
async function login(page,url,i){await page.goto(url);const input=page.locator('#player-name');await input.waitFor();assert.equal(await input.getAttribute('type'),'text');assert.equal(await input.isDisabled(),false);assert.equal(await page.locator('.entry-form input').count(),1);assert.equal(await page.locator('label[for="player-name"]').textContent(),'Μικρό όνομα για νέο προφίλ');assert.equal(await page.locator('details.recovery-panel').evaluate(d=>d.open),false);assert.equal(await input.getAttribute('autocomplete'),'given-name');const firstName=i===0?'Synthetic':'Δοκιμή';await input.fill(firstName);const prep=page.waitForRequest(r=>r.url().endsWith('/api/register/prepare')&&r.method()==='POST');const request=page.waitForRequest(r=>r.url().endsWith('/api/login')&&r.method()==='POST');await page.getByRole('button',{name:'Δημιουργία νέου προφίλ',exact:true}).click();assert.deepEqual((await prep).postDataJSON(),{resume:false});assert.deepEqual((await request).postDataJSON(),{name:firstName});await page.locator('.app-shell').waitFor({timeout:15000});assert.equal(await page.evaluate(()=>location.hash),'');const session=(await page.context().cookies()).find(c=>c.name==='__Host-sa_new_session');assert.ok(session?.httpOnly&&session.secure);assert.equal(await page.evaluate(secret=>JSON.stringify({...localStorage,...sessionStorage}).includes(secret),session.value),false);}
async function nav(page,name){const width=page.viewportSize().width;const n=width<=760?'Πλοήγηση κινητού':'Κύρια πλοήγηση';await page.getByRole('navigation',{name:n,exact:true}).getByRole('button',{name,exact:name!=='Αρένα'}).click()}
async function chooseA(page){const target=page.locator('.answers button').filter({has:page.locator('p').filter({hasText:/^A$/})});await target.focus();await target.press('Space');assert.equal(await target.getAttribute('aria-pressed'),'true');assert.equal(await page.locator('.answers button[aria-pressed="true"]').count(),1);assert.equal(await page.locator('.answers button.selected').count(),1);assert.equal(await target.evaluate(el=>el.classList.contains('selected')),true)}
async function button(page,name){await page.getByRole('button',{name,exact:true}).click()}
for(const [name,engine] of [['chromium',chromium],['webkit',webkit]]){
  if(process.env.SA_BROWSER_ENGINE && process.env.SA_BROWSER_ENGINE!==name)continue;
  const {db,server,url}=await fixture();let browser;
  try{
    browser=await engine.launch({headless:true,...(name==='chromium' && process.env.SA_CHROMIUM_PATH ? {executablePath:process.env.SA_CHROMIUM_PATH,args:['--no-sandbox']} : {})});
    const desktop=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:1440,height:900},reducedMotion:'reduce'});
    const mobile=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:390,height:844},hasTouch:true,reducedMotion:'reduce'});
    for(const ctx of [desktop,mobile])await ctx.route('**/*',r=>new URL(r.request().url()).origin===url?r.continue():r.abort());
    const p=await desktop.newPage(),q=await mobile.newPage();const errors=[];for(const page of [p,q]){page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(String(e)))}
    const entryResponse=await p.goto(url);assert.ok(entryResponse);const securityHeaders=entryResponse.headers();assert.match(securityHeaders['content-security-policy'],/frame-ancestors 'none'/);assert.match(securityHeaders['content-security-policy'],/script-src 'self';/);assert.equal(securityHeaders['x-frame-options'],'DENY');assert.equal(securityHeaders['cache-control'],'no-store');await p.locator('#player-name').waitFor();await p.evaluate(()=>{const script=document.createElement('script');script.textContent='window.__saUnsafeInlineExecuted=true';document.head.appendChild(script);script.remove()});assert.equal(await p.evaluate(()=>Object.hasOwn(window,'__saUnsafeInlineExecuted')),false);console.log(JSON.stringify({browser:name,documentCsp:'PASS',inlineScriptBlocked:'PASS'}));await responsive(p,name+' entry');await p.setViewportSize({width:1440,height:900});
    assert.equal(await p.locator('#player-name').isDisabled(),false);await login(p,url,0);await login(q,url,1);for(const page of [p,q]){const mono=await page.locator('main .eyebrow').first().evaluate(el=>getComputedStyle(el).fontFamily);assert.match(mono,/monospace/); }console.log(JSON.stringify({browser:name,metadataMonospaceFallback:'PASS'}));console.log(JSON.stringify({browser:name,nameOnlyRegistration:'PASS',singleNameField:'PASS',secretStorage:'ABSENT'}));await responsive(p,name+' dashboard');await p.setViewportSize({width:1440,height:900});await noOverflow(q,name+' mobile dashboard');
    const trigger=p.locator('.command-trigger');
    await trigger.focus();await p.keyboard.press('Enter');
    const palette=p.getByRole('dialog',{name:'Αναζήτηση εντολών',exact:true});
    await palette.waitFor();
    await palette.locator('input').waitFor();
    assert.equal(await palette.locator('input').evaluate(el=>document.activeElement===el),true);
    await p.keyboard.press('Shift+Tab');
    assert.equal(await palette.locator('.palette-results button').last().evaluate(el=>document.activeElement===el),true);
    await p.keyboard.press('Tab');
    assert.equal(await palette.locator('input').evaluate(el=>document.activeElement===el),true);
    await palette.locator('input').fill('zzzz-no-match');
    await p.keyboard.press('Tab');
    assert.equal(await palette.locator('.palette-close').evaluate(el=>document.activeElement===el),true);
    await p.keyboard.press('Tab');
    assert.equal(await palette.locator('input').evaluate(el=>document.activeElement===el),true);
    await p.keyboard.press('Escape');
    await palette.waitFor({state:'hidden'});
    await p.waitForFunction(()=>document.activeElement===document.querySelector('.command-trigger'));
    console.log(JSON.stringify({browser:name,keyboardDialog:'PASS',focusTrap:'PASS',focusRestored:'PASS'}));
    await nav(q,'Εξάσκηση');await button(q,'Έναρξη');await chooseA(q);await button(q,'Επιβεβαίωση');await q.locator('.explanation').waitFor();assert.match(await q.locator('.explanation').innerText(),/120 XP/);await noOverflow(q,name+' mobile practice');
    await q.locator('.segmented').getByRole('button',{name:'Εξέταση',exact:true}).click();await button(q,'Έναρξη / συνέχιση εξέτασης');
    for(let i=1;i<=5;i++){await q.locator('.question-card .eyebrow').filter({hasText:new RegExp('^'+i+'/5$')}).waitFor();await chooseA(q);await button(q,'Υποβολή')}
    await q.getByRole('heading',{name:'Αποτέλεσμα εξέτασης'}).waitFor();assert.match(await q.locator('.completion-card').innerText(),/5\/5/);assert.match(await q.locator('.completion-card').innerText(),/600 XP/);await noOverflow(q,name+' mobile exam');
    const beforeRecovery=await q.evaluate(async()=>await (await fetch('/api/me')).json());
    const playerCount=db.prepare('SELECT COUNT(*) n FROM players').get().n;
    const unavailable=route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Synthetic temporary failure'})});
    await q.route('**/api/me',unavailable);
    try{
      await q.reload();await q.getByRole('alert').waitFor();
      assert.equal(await q.locator('#player-name').count(),0);
      assert.equal(await q.locator('.app-shell').count(),0);
    }finally{await q.unroute('**/api/me',unavailable)}
    await button(q,'Επανάληψη σύνδεσης');await q.locator('.app-shell').waitFor();
    assert.match(await q.locator('.level-bottom').innerText(),/720 XP/);
    const afterRecovery=await q.evaluate(async()=>await (await fetch('/api/me')).json());
    assert.equal(afterRecovery.profile.id,beforeRecovery.profile.id);
    assert.deepEqual(afterRecovery.totals,beforeRecovery.totals);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM players').get().n,playerCount);
    console.log(JSON.stringify({browser:name,sessionBootstrap503Recovery:'PASS',identityPreserved:true,noDuplicatePlayer:true}));
    await nav(p,'Αρένα');await button(p,'Νέο δωμάτιο');await p.locator('.room-code').waitFor();const code=(await p.locator('.room-code').innerText()).trim();
    await nav(q,'Αρένα');await q.locator('#room-code').fill(code);await button(q,'Συμμετοχή / επανασύνδεση');await q.locator('.room-code').waitFor();
    await p.locator('.player-list').getByText('Δοκιμή',{exact:true}).waitFor();await button(p,'Έναρξη');await Promise.all([p.locator('.answers').waitFor(),q.locator('.answers').waitFor()]);
    // Disable visibility-driven polling only during the measured submission window.
    // Submission UI must work from the authoritative POST ACK alone, not a follow-up GET.
    const submissionRequests={post:0,get:0};
    const countSubmit=req=>{const u=new URL(req.url());if(u.pathname==='/api/rooms/'+code+'/answer'&&req.method()==='POST')submissionRequests.post++;if(u.pathname==='/api/rooms/'+code&&req.method()==='GET')submissionRequests.get++};
    for(const page of [p,q])await page.evaluate(()=>Object.defineProperty(document,'hidden',{configurable:true,value:true}));
    for(const page of [p,q])page.on('request',countSubmit);
    try{
      await Promise.all([chooseA(p),chooseA(q)]);
      await Promise.all([button(p,'Υποβολή'),button(q,'Υποβολή')]);
      await Promise.all([p.getByRole('button',{name:'Καταχωρήθηκε',exact:true}).waitFor(),q.getByRole('button',{name:'Καταχωρήθηκε',exact:true}).waitFor()]);
      assert.deepEqual(submissionRequests,{post:2,get:0});
      assert.equal(db.prepare('SELECT COUNT(*) n FROM attempts WHERE room_id=? AND round=1').get(code).n,2);
      console.log(JSON.stringify({browser:name,authoritativeAck:'PASS',postRequests:2,immediateSnapshotGets:0,storedSubmissions:2}));
    }finally{
      for(const page of [p,q]){page.off('request',countSubmit);await page.evaluate(()=>Reflect.deleteProperty(document,'hidden'))}
    }
    await q.reload();await q.locator('.app-shell').waitFor();await nav(q,'Αρένα');await q.locator('.room-code').waitFor();assert.equal((await q.locator('.room-code').innerText()).trim(),code);await q.getByRole('button',{name:'Καταχωρήθηκε',exact:true}).waitFor();assert.equal(db.prepare('SELECT COUNT(*) n FROM rooms').get().n,1);await noOverflow(q,name+' mobile room');
    // Exercise an actual HTTP 429 on an idempotent room read; keep server scores and
    // participant identity untouched. The bounded backoff must not cause POST retries.
    const pressurePath='**/api/rooms/'+code;
    const pressureReads=[];
    const pressureWrites=[];
    const pressureCounter=req=>{if(req.method()==='POST'&&new URL(req.url()).pathname.startsWith('/api/rooms/'))pressureWrites.push(req.url())};
    const pressureHandler=async route=>{
      if(route.request().method()!=='GET')return route.continue();
      pressureReads.push(Date.now());
      if(pressureReads.length===1)return route.fulfill({status:429,contentType:'application/json',headers:{'Retry-After':'1'},body:JSON.stringify({error:'Synthetic resource pressure'})});
      return route.continue();
    };
    q.on('request',pressureCounter);await q.route(pressurePath,pressureHandler);
    try{
      await q.getByRole('alert').filter({hasText:'Προσωρινός περιορισμός πόρων'}).waitFor({timeout:15000});
      assert.equal(pressureReads.length,1);
      const recovered=q.waitForResponse(r=>r.url().endsWith('/api/rooms/'+code)&&r.status()===200,{timeout:25000});
      await recovered;
      await q.getByRole('alert').filter({hasText:'Προσωρινός περιορισμός πόρων'}).waitFor({state:'hidden',timeout:5000});
      assert.equal(pressureReads.length,2);
      assert.ok(pressureReads[1]-pressureReads[0]>=10000);
      assert.equal(pressureWrites.length,0);
      assert.equal(db.prepare('SELECT COUNT(*) n FROM attempts WHERE room_id=? AND round=1').get(code).n,2);
      console.log(JSON.stringify({browser:name,resourcePressure429Recovery:'PASS',readRequests:pressureReads.length,backoffMs:pressureReads[1]-pressureReads[0],postRetries:pressureWrites.length}));
    }finally{await q.unroute(pressurePath,pressureHandler);q.off('request',pressureCounter)}

    assert.equal(db.prepare('SELECT COUNT(*) n FROM exam_answers').get().n,5);assert.equal(db.prepare('SELECT COUNT(*) n FROM attempts').get().n,8);assert.deepEqual(errors,[]);
    await nav(p,'Μάθηση');
    const pathCard=p.locator('.path-card').filter({has:p.getByRole('heading',{name:'Κρατήσεις & κύκλος μίσθωσης',exact:true})});
    await pathCard.getByRole('button',{name:'Άνοιγμα διαδρομής',exact:true}).click();
    assert.equal(await p.locator('#category').inputValue(),'reservations');
    await button(p,'Έναρξη');
    const missedPrompt=await p.locator('.question-card h1').innerText();
    await p.locator('.answers button').filter({has:p.locator('p').filter({hasText:/^B$/})}).click();
    await button(p,'Επιβεβαίωση');await p.locator('.explanation').waitFor();
    await nav(p,'Επιδόσεις');await button(p,'Επανάληψη λαθών');
    assert.equal(await p.locator('#practice-mode').inputValue(),'review');
    await button(p,'Έναρξη');
    assert.equal(await p.locator('.question-card h1').innerText(),missedPrompt);
    await chooseA(p);await button(p,'Επιβεβαίωση');await p.locator('.explanation').waitFor();
    await button(p,'Συνέχεια');await p.getByRole('heading',{name:'Ολοκλήρωση 1 ερωτήσεων',exact:true}).waitFor();
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({browser:name,categoryChallenge:'PASS',mistakeReview:'PASS'}));
    await nav(p,'Αρχική');assert.match(await p.getByTestId('first-correct').innerText(),/Κατακτήθηκε/);
    await nav(p,'Μάθηση');assert.match(await p.getByTestId('campaign-reservations').innerText(),/1\/8/);
    await p.reload();await p.locator('.app-shell').waitFor();
    assert.match(await p.getByTestId('first-correct').innerText(),/Κατακτήθηκε/);
    await nav(p,'Μάθηση');assert.match(await p.getByTestId('campaign-reservations').innerText(),/1\/8/);
    assert.match(await p.getByTestId('campaign-summary').innerText(),/0\/1/);
    await noOverflow(p,name+' campaign');
    console.log(JSON.stringify({browser:name,campaignMastery:'PASS',achievementPersistence:'PASS'}));
    await nav(p,'Επιδόσεις');
    assert.match(await p.getByTestId('average-response-time').innerText(),/\d+[,.]\d s/);
    assert.match(await p.getByTestId('timed-sample').innerText(),/2\/2/);
    await p.reload();await p.locator('.app-shell').waitFor();await nav(p,'Επιδόσεις');
    assert.match(await p.getByTestId('average-response-time').innerText(),/\d+[,.]\d s/);
    assert.match(await p.getByTestId('timed-sample').innerText(),/2\/2/);
    console.log(JSON.stringify({browser:name,responseAnalytics:'PASS'}));
    const separate=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:390,height:844},reducedMotion:'reduce'});
    try{const clone=await separate.newPage();await login(clone,url,1);const profile=await clone.evaluate(async()=>await (await fetch('/api/me')).json());assert.equal(profile.profile.displayName,'Δοκιμή');assert.deepEqual(profile.totals,{attempts:0,correct:0,xp:0});const original=await q.evaluate(async()=>await (await fetch('/api/me')).json());assert.notEqual(profile.profile.id,original.profile.id);assert.equal(original.totals.xp,720);console.log(JSON.stringify({browser:name,sameNameIsolation:'PASS'}));}finally{await separate.close()}
    // Delay a real advance response until the host has left the view.
    await nav(p,'Αρένα');await p.locator('.room-code').waitFor();assert.equal((await p.locator('.room-code').innerText()).trim(),code);
    let release,observed,rejectObserved;
    const held=new Promise((resolve,reject)=>{observed=resolve;rejectObserved=reject});
    const gate=new Promise(resolve=>{release=resolve});
    const pattern='**/api/rooms/*/advance';
    const intercept=async route=>{try{const response=await route.fetch();assert.equal(response.status(),200);observed();await gate;await route.fulfill({response})}catch(e){rejectObserved(e);throw e}};
    await p.route(pattern,intercept);
    try{
      await button(p,'Επόμενος γύρος');
      await Promise.race([held,new Promise((_,reject)=>{const timer=setTimeout(()=>reject(new Error('Delayed advance response not received')),10000);timer.unref()})]);
      await button(p,'Επιστροφή');
      await p.getByRole('button',{name:'Νέο δωμάτιο',exact:true}).waitFor();
      const delivered=p.waitForResponse(r=>r.url().endsWith('/advance')&&r.request().method()==='POST');
      release();assert.equal((await delivered).status(),200);
      await p.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Νέο δωμάτιο'&&!b.disabled));
      assert.equal(await p.locator('.room-code').count(),0);
      assert.equal(db.prepare('SELECT round FROM rooms WHERE id=?').get(code).round,2);
      await button(p,'Συνέχιση ενεργού δωματίου');
      await p.locator('.question-card .eyebrow').filter({hasText:'ΓΥΡΟΣ 2/5'}).waitFor();
      console.log(JSON.stringify({browser:name,lateResponseAfterBack:'PASS',explicitResumeAfterBack:'PASS'}));
    }finally{release();await p.unroute(pattern,intercept)}
    // Real browser offline emulation, after the earlier successful rejoin.
    // The host advances while the mobile participant has no network connection.
    await q.locator('.question-card .eyebrow').filter({hasText:'ΓΥΡΟΣ 2/5'}).waitFor();
    await Promise.all([chooseA(p),chooseA(q)]);
    await Promise.all([button(p,'Υποβολή'),button(q,'Υποβολή')]);
    await Promise.all([p.getByRole('button',{name:'Καταχωρήθηκε',exact:true}).waitFor(),q.getByRole('button',{name:'Καταχωρήθηκε',exact:true}).waitFor()]);
    const mobileIdentity=await q.evaluate(async()=>{const r=await fetch('/api/me');return (await r.json()).profile.id});
    const beforeOffline=db.prepare('SELECT COUNT(*) n FROM attempts WHERE room_id=? AND player_id=?').get(code,mobileIdentity).n;
    assert.equal(beforeOffline,2);
    // Observe real network isolation, not a deliberately failed polling request.
    // Once the browser reports offline, no new room GET/POST is permitted.
    let offlineRequests=0;
    const countOffline=r=>{if(new URL(r.url()).pathname.startsWith('/api/rooms/'+code))offlineRequests++};
    await mobile.setOffline(true);
    try{
      await q.getByTestId('fallback-connection').filter({hasText:'Εκτός σύνδεσης'}).waitFor({timeout:20000});
      q.on('request',countOffline);
      assert.equal(await q.getByRole('button',{name:'Καταχωρήθηκε',exact:true}).isDisabled(),true);
      await button(p,'Επόμενος γύρος');
      await p.locator('.question-card .eyebrow').filter({hasText:'ΓΥΡΟΣ 3/5'}).waitFor();
      // More than one maximum healthy fallback interval must elapse without traffic.
      await q.waitForTimeout(11000);
      assert.equal(offlineRequests,0,'Offline fallback must not issue requests');
      assert.match(await q.locator('.question-card .eyebrow').innerText(),/ΓΥΡΟΣ 2\/5/);
    }finally{q.off('request',countOffline);await mobile.setOffline(false)}
    // No manual retry: the online event resumes the same authoritative room.
    await q.getByTestId('fallback-connection').waitFor({state:'hidden',timeout:20000});
    await q.locator('.question-card .eyebrow').filter({hasText:'ΓΥΡΟΣ 3/5'}).waitFor({timeout:20000});
    assert.equal(await q.locator('.field-error').count(),0);
    assert.equal(await q.locator('.answers button[aria-pressed="true"]').count(),0);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM attempts WHERE room_id=? AND player_id=?').get(code,mobileIdentity).n,beforeOffline);
    const recoveredProfile=await q.evaluate(async()=>await (await fetch('/api/me')).json());
    assert.equal(recoveredProfile.profile.id,mobileIdentity);
    assert.equal(recoveredProfile.totals.xp,720);
    console.log(JSON.stringify({browser:name,mobileNetworkInterruption:'PASS',offlineRequests,automaticRecovery:true,recoveredRound:3,identityPreserved:true,noDuplicateAttempts:true,persistentXp:720}));
    // Separate synthetic participant and question fixture; preserve prior regression results.
    for(const row of db.prepare('SELECT id,prompt FROM questions').all()){db.prepare('UPDATE questions SET prompt=?,options=?,answer=? WHERE id=?').run(JSON.stringify({...JSON.parse(row.prompt),kind:'multiple'}),JSON.stringify(['a','b','c'].map(id=>({id,text:{el:id.toUpperCase(),en:id.toUpperCase()}}))),JSON.stringify(['a','b']),row.id)}
    const formats=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:390,height:844},reducedMotion:'reduce'});
    try{
      const f=await formats.newPage();f.on('pageerror',e=>errors.push(String(e)));await login(f,url,9);await nav(f,'Εξάσκηση');
      await button(f,'Έναρξη');
      await f.locator('.answers button').filter({has:f.locator('p').filter({hasText:/^B$/})}).click();
      await f.locator('.answers button').filter({has:f.locator('p').filter({hasText:/^A$/})}).click();
      assert.equal(await f.locator('.answers button[aria-pressed="true"]').count(),2);
      await button(f,'Επιβεβαίωση');await f.locator('.explanation.success').waitFor();
      for(const row of db.prepare('SELECT id,prompt FROM questions').all()){db.prepare('UPDATE questions SET prompt=?,answer=? WHERE id=?').run(JSON.stringify({...JSON.parse(row.prompt),kind:'sequence'}),JSON.stringify(['c','a','b']),row.id)}
      await button(f,'Συνέχεια');await f.getByText('Επίλεξε όλα τα βήματα με τη σωστή σειρά.',{exact:false}).waitFor();
      assert.equal(await f.getByRole('button',{name:'Επιβεβαίωση',exact:true}).isDisabled(),true);
      for(const letter of ['C','A','B'])await f.locator('.answers button').filter({has:f.locator('p').filter({hasText:new RegExp('^'+letter+'$')})}).click();
      assert.equal(await f.locator('.answers button[aria-pressed="true"]').count(),3);
      await noOverflow(f,name+' sequence');await button(f,'Επιβεβαίωση');await f.locator('.explanation.success').waitFor();
      assert.deepEqual(await f.locator('.question-card ol li').allTextContents(),['C','A','B']);
      console.log(JSON.stringify({browser:name,multipleAnswer:'PASS',procedureSequence:'PASS'}));
    }finally{await formats.close()}
    // V7 recovery and PWA exercise in fresh independent contexts.
    const v7=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:375,height:844},reducedMotion:'reduce'});
    const restored=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:1440,height:900},reducedMotion:'reduce'});
    try{
      const a=await v7.newPage(),b=await restored.newPage();
      for(const page of [a,b]){page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(String(e)))}
      await login(a,url,0);
      const original=await a.evaluate(async()=>await (await fetch('/api/me',{cache:'no-store'})).json());
      await a.locator('.top-actions .avatar').click();
      await a.getByRole('button',{name:'Δημιουργία / αντικατάσταση'}).click();
      const issued=a.locator('#issued-recovery');await issued.waitFor();const code=await issued.inputValue();assert.match(code,/^[a-f0-9]{64}$/);
      assert.equal(await a.evaluate(secret=>JSON.stringify({...localStorage,...sessionStorage}).includes(secret),code),false);
      await noOverflow(a,name+' recovery settings');
      await a.getByRole('button',{name:'Απόκρυψη',exact:true}).click();
      await b.goto(url);await b.locator('#player-name').waitFor();
      await b.locator('.recovery-panel summary').click();await b.locator('#recovery-code').fill(code);
      await b.getByRole('button',{name:'Ανάκτηση',exact:true}).click();await b.locator('.app-shell').waitFor();
      assert.equal((await b.evaluate(async()=>await (await fetch('/api/me',{cache:'no-store'})).json())).profile.id,original.profile.id);
      await nav(b,'Μάθηση');await b.locator('.recommendation-card').waitFor();await noOverflow(b,name+' recommendations');
      await b.setViewportSize({width:375,height:844});await noOverflow(b,name+' recommendations mobile');
      const manifest=await a.evaluate(async()=>await (await fetch('/manifest.webmanifest')).json());
      assert.equal(manifest.display,'standalone');assert.equal(manifest.scope,'/');assert.equal(manifest.icons.length,2);
      for(const icon of manifest.icons){const size=await a.evaluate(async src=>{const image=new Image();image.src=src;await image.decode();return [image.naturalWidth,image.naturalHeight]},icon.src);assert.equal(size.join('x'),icon.sizes)}
      console.log(JSON.stringify({browser:name,scenario:'v7-recovery-manifest',result:'PASS',recovery:'PASS',manifest:'PASS',icons:'PASS'}));
      await checkPwaLifecycle(browser,name);
    }finally{await v7.close();await restored.close()}
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({browser:name,result:'PASS',widths,practice:1,examAnswers:5,multiplayerBrowserParticipants:2,reconnect:'PASS',persistentXP:720,pageErrors:errors.length}));
  }finally{if(browser)await browser.close();await new Promise(ok=>{server.closeAllConnections();server.close(ok)});db.close()}
}
