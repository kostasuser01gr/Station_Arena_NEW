import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync,statSync} from 'node:fs';
import {createServer} from 'node:http';
import {createServer as createHttps} from 'node:https';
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
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2','.webmanifest':'application/manifest+json'};
// HTTPS browser adapter for the same application HTTP handlers. Workerd tests cover DO and WebSocket transport.
const widths=[320,375,390,430,768,1024,1440,1920];
function adapter(sqlite){
 function statement(sql,p=[]){
  const f=()=>sqlite.prepare(sql);
  const exec=()=>({success:true,meta:{changes:Number(f().run(...p).changes)}});
  return {bind:(...x)=>statement(sql,x),first:async()=>f().get(...p)??null,all:async()=>({results:f().all(...p)}),run:async()=>exec(),exec};
 }
 return {prepare:sql=>statement(sql),batch:async xs=>{sqlite.exec('BEGIN');try{const result=xs.map(s=>s.exec());sqlite.exec('COMMIT');return result;}catch(e){sqlite.exec('ROLLBACK');throw e;}}};
}
async function fixture(){
 const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys=ON');
 for(const name of readdirSync('migrations').filter(x=>x.endsWith('.sql')).sort())db.exec(readFileSync('migrations/'+name,'utf8'));
 for(let i=0;i<8;i++){const t=JSON.stringify({el:'Synthetic question '+i,en:'Synthetic question '+i});const opts=JSON.stringify([{id:'a',text:{el:'A',en:'A'}},{id:'b',text:{el:'B',en:'B'}}]);db.prepare('INSERT INTO questions VALUES(?,?,?,?,?,?,?,?,?)').run('q'+i,'reservations',1,t,opts,'a',t,'SYNTHETIC',1);}
 const env={DB:adapter(db),SA_OPEN_SESSION_MARKER:OPEN_MARKER,ASSETS:{async fetch(req){
  let p=resolve(root,'.'+decodeURIComponent(new URL(req.url).pathname));
  if(p!==root&&!p.startsWith(root+sep))return new Response('Forbidden',{status:403});
  try{if(!statSync(p).isFile())p=resolve(root,'index.html');}catch{if(extname(p))return new Response('Not found',{status:404});p=resolve(root,'index.html');}
  return new Response(readFileSync(p),{headers:{'Content-Type':mime[extname(p)]||'application/octet-stream'}});
 }}};
 const serve=protocol=>async(req,res)=>{try{
  const request=new Request(protocol+'://'+req.headers.host+req.url,{method:req.method,headers:req.headers,...(req.method==='POST'?{body:Readable.toWeb(req),duplex:'half'}:{})});
  const response=(await openRegistrationApi(request,env,'synthetic'))??(await v8Api(request,env,OPEN_MARKER))??(await v8Personal(request,env))??(await v8Team(request,env,OPEN_MARKER))??(await v8Legacy(request,env))??(await v8Activity(request,env))??await worker.fetch(request,env);
  const headers=Object.fromEntries(response.headers);if(response.headers.has('set-cookie'))headers['set-cookie']=response.headers.getSetCookie();
  res.writeHead(response.status,headers);res.end(Buffer.from(await response.arrayBuffer()));
 }catch{res.writeHead(500).end('Synthetic fixture failure');}};
 const server=createHttps({key:readFileSync(process.env.SA_TEST_TLS_KEY),cert:readFileSync(process.env.SA_TEST_TLS_CERT)},serve('https'));
 const publicLoopback=createServer(serve('http'));
 await Promise.all([server,publicLoopback].map(x=>new Promise((ok,no)=>{x.once('error',no);x.listen(0,'127.0.0.1',ok)})));
 return {db,server,publicLoopback,url:'https://127.0.0.1:'+server.address().port,pwa:'http://127.0.0.1:'+publicLoopback.address().port};
}
const api=(page,path)=>page.evaluate(async p=>{const r=await fetch('/api/'+p);return {status:r.status,data:await r.json()}},path);
async function responsive(page,name){for(const width of widths){await page.setViewportSize({width,height:900});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),name+' overflow at '+width);}}
async function login(page,value,status){
 await page.locator('#player-name').fill(value);
 const pending=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/login');
 await page.getByRole('button',{name:'Δημιουργία νέου προφίλ',exact:true}).click();
 assert.equal((await pending).status(),status);
}
const presentationOnly=process.env.SA_PRESENTATION_ONLY==='1';
const participantAudit=process.env.SA_PARTICIPANT_AUDIT==='1';
for(const [name,engine] of [['chromium',chromium],['webkit',webkit]]){
 if(process.env.SA_BROWSER_ENGINE&&process.env.SA_BROWSER_ENGINE!==name)continue;
 const executablePath=name==='chromium'?process.env.SA_CHROMIUM_PATH:undefined;
 const browser=await engine.launch({headless:true,...(executablePath?{executablePath}:{})}),f=await fixture(),contexts=[];
 try{
  const open=async()=>{const context=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:1440,height:900},reducedMotion:'reduce',serviceWorkers:'block'});contexts.push(context);const page=await context.newPage();page.setDefaultTimeout(20000);await page.goto(f.url);await page.locator('#player-name').waitFor();return {context,page}};
  if(process.env.SA_MULTIPLAYER_INCIDENT==='1'){
   const {page:host}=await open(),{page:guest}=await open();
   await login(host,'Δοκιμή',200);await login(guest,'Ομάδα',200);
   const post=(page,path,body)=>page.evaluate(async ({path,body})=>{
    const out=await fetch('/api/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    return {status:out.status,data:await out.json()};
   },{path,body});
   const made=await post(host,'rooms/create',{operationId:'76d855a7-0200-4747-b479-a8d17a410d48'});
   assert.equal(made.status,200);const id=made.data.id;
   assert.equal((await post(guest,'rooms/join',{id})).status,200);
   assert.equal((await post(host,'rooms/'+id+'/advance',{round:0})).status,200);
   f.db.prepare('UPDATE rooms SET deadline=? WHERE id=?').run(Date.now()-1000,id);
   // Simulate transient WebSocket 1008 on a valid authenticated room view.
   await guest.route('**/api/rooms/**',async route=>{
    const response=await route.fetch();
    if(response.ok()){
     const data=await response.json();
     if(data?.id&&Array.isArray(data.players)){
      await route.fulfill({response,json:{...data,realtime:true}});return;
     }
    }
    await route.fulfill({response});
   });
   await guest.routeWebSocket('**/api/rooms/**/events',ws=>ws.close({code:1008,reason:'Synthetic transient transport interruption'}));
   await guest.getByRole('button',{name:'Αρένα'}).filter({visible:true}).click();
   await guest.getByText('Ο χρόνος του γύρου έληξε. Το δωμάτιο παραμένει ανοιχτό.',{exact:true}).waitFor();
   assert.ok(await guest.getByRole('button',{name:'Υποβολή',exact:true}).isDisabled());
   await guest.getByText('Εφεδρικός συγχρονισμός',{exact:true}).waitFor();
   await guest.getByRole('button',{name:'Επόμενος γύρος',exact:true}).click();
   await guest.getByText('ΓΥΡΟΣ 2/5',{exact:true}).waitFor();
   assert.equal(f.db.prepare('SELECT COUNT(*) n FROM attempts WHERE room_id=?').get(id).n,0);
   assert.equal(f.db.prepare('SELECT COUNT(*) n FROM members WHERE room_id=?').get(id).n,2);
   // A newer unrelated membership must not replace the room of the refreshed tab.
   const other=(await post(host,'rooms/create',{operationId:'76d855a7-0200-4747-b479-a8d17a410d49'})).data.id;
   assert.notEqual(other,id);assert.equal((await post(guest,'rooms/join',{id:other})).status,200);
   await guest.route('**/api/v8/preferences',r=>r.fulfill({status:503,json:{error:'Synthetic temporarily unavailable'}}));
   await guest.reload();
   await guest.getByText('ΓΥΡΟΣ 2/5',{exact:true}).waitFor();
   assert.equal(await guest.locator('.room-code').innerText(),id);
   assert.equal(f.db.prepare('SELECT COUNT(*) n FROM rooms').get().n,2);

   console.log(JSON.stringify({result:'PASS',scenario:'expired-round-with-interrupted-websocket',browser:name,production:false}));
   continue;
  }
  if(participantAudit){
   const greek='Ανάκτηση υπάρχοντος προφίλ (προαιρετικό)',english='Recover an existing profile (optional)';
   const primary='Δημιουργία νέου προφίλ';
   const {page:p}=await open();
   const panel=p.locator('details.recovery-panel');
   const field=p.locator('#recovery-code');
   async function entry(label){
    assert.equal(await panel.locator('summary').innerText(),label);
    assert.equal(await panel.evaluate(el=>el.open),false);
    assert.equal(await field.isVisible(),false);
    assert.equal(await p.locator('.entry-form input').count(),1);
    assert.equal(await p.locator('.entry-form input[autocomplete=given-name]').count(),1);
    assert.equal(await p.locator('#issued-recovery').count(),0);
   }
   await entry(greek);
   assert.equal(await p.locator('html').getAttribute('lang'),'el');
   await p.getByLabel('Γλώσσα',{exact:true}).selectOption('en');
   await p.getByRole('button',{name:'Create new profile',exact:true}).waitFor();
   await entry(english);
   assert.equal(await p.locator('html').getAttribute('lang'),'en');
   await panel.locator('summary').focus();
   await p.keyboard.press('Enter');
   assert.equal(await panel.evaluate(el=>el.open),true);
   assert.equal(await field.isVisible(),true);
   await p.getByText('Use this option only if you already have a profile and have lost access to it.',{exact:true}).waitFor();
   await responsive(p,name+' English entry with optional recovery');
   await p.setViewportSize({width:1440,height:900});
   await panel.locator('summary').click();
   await p.getByLabel('Language',{exact:true}).selectOption('el');
   await p.getByRole('button',{name:primary,exact:true}).waitFor();
   await entry(greek);
   await panel.locator('summary').click();
   await p.getByText('Χρησιμοποίησε αυτή την επιλογή μόνο αν έχεις ήδη προφίλ και έχεις χάσει την πρόσβαση σε αυτό.',{exact:true}).waitFor();
   await responsive(p,name+' Greek entry with optional recovery');
   await p.setViewportSize({width:1440,height:900});
   await field.fill('0'.repeat(64));
   await p.getByRole('button',{name:'Ανάκτηση',exact:true}).click();
   await p.locator('#recovery-error[role="alert"]').waitFor();
   assert.equal(await field.getAttribute('aria-invalid'),'true');
   assert.match(await field.getAttribute('aria-describedby'),/recovery-error/);
   await panel.locator('summary').click();
   await login(p,'12345',400);
   await p.locator('#player-name-error[role="alert"]').waitFor();
   assert.equal(await p.locator('#player-name').getAttribute('aria-invalid'),'true');
   assert.equal(await p.locator('#player-name').getAttribute('aria-describedby'),'player-name-error');
   await login(p,'Δοκιμή',200);
   await p.locator('.app-shell').waitFor();
   const trigger=p.locator('.command-trigger');
   await trigger.focus();
   await p.keyboard.press('Enter');
   const dialog=p.getByRole('dialog',{name:'Αναζήτηση εντολών'});
   await dialog.waitFor();
   assert.equal(await dialog.getAttribute('aria-modal'),'true');
   await p.waitForFunction(()=>document.activeElement?.matches('.palette-input input'));
   await p.keyboard.press('Shift+Tab');
   assert.equal(await dialog.evaluate(el=>el.contains(document.activeElement)),true);
   await p.keyboard.press('Tab');
   assert.equal(await dialog.locator('input').evaluate(el=>el===document.activeElement),true);
   await p.keyboard.press('Escape');
   await dialog.waitFor({state:'hidden'});
   await p.waitForFunction(()=>document.activeElement?.matches('.command-trigger'));
   await p.setViewportSize({width:320,height:900});
   const menu=p.getByRole('button',{name:'Μενού',exact:true});
   const navigation=p.getByRole('navigation',{name:'Κύρια πλοήγηση',exact:true});
   await navigation.waitFor({state:'hidden'});
   await menu.focus();
   await p.keyboard.press('Enter');
   await navigation.waitFor();
   await p.waitForFunction(()=>document.activeElement?.matches('#workspace-sidebar nav button'));
   await p.keyboard.press('Escape');
   await navigation.waitFor({state:'hidden'});
   assert.equal(await menu.evaluate(el=>el===document.activeElement),true);
   assert.ok((await menu.boundingBox()).width>=24&&(await menu.boundingBox()).height>=24);
   await p.setViewportSize({width:1440,height:900});
   const id=(await api(p,'me')).data.profile.id;
   await p.reload();
   await p.locator('.app-shell').waitFor();
   assert.equal((await api(p,'me')).data.profile.id,id);
   assert.equal(await p.locator('#player-name').count(),0);
   async function screens(locale,routes){
    assert.equal(await p.locator('html').getAttribute('lang'),locale);
    const nav=p.getByRole('navigation',{name:locale==='el'?'Κύρια πλοήγηση':'Primary navigation',exact:true});
    for(const label of routes){
     await nav.getByRole('button',{name:new RegExp('^'+label+'(?: |$)')}).click();
     const region=p.getByRole('region',{name:label,exact:true});
     await region.getByRole('heading').first().waitFor();
     for(const progress of await region.getByRole('progressbar').all()){
      const semantics=await progress.evaluate(el=>({
       name:el.getAttribute('aria-label'),
       min:Number(el.getAttribute('aria-valuemin')),
       max:Number(el.getAttribute('aria-valuemax')),
       now:Number(el.getAttribute('aria-valuenow')),
      }));
      assert.ok(semantics.name?.trim());
      assert.ok(Number.isFinite(semantics.now)&&semantics.min<=semantics.now&&semantics.now<=semantics.max);
     }
     await responsive(p,name+' '+locale+' '+label);
     await p.setViewportSize({width:1440,height:900});
    }
   }
   await screens('el',['Αρχική','Προφίλ','Ομάδα','Μάθηση','Εξάσκηση','Αρένα','Εγχειρίδιο','Επιδόσεις']);
   await p.getByRole('button',{name:'Ρυθμίσεις προφίλ',exact:true}).click();
   await p.getByRole('heading',{name:'Ανάκτηση προόδου (προαιρετικό)',exact:true}).waitFor();
   await responsive(p,name+' Greek settings');
   await p.setViewportSize({width:1440,height:900});
   const prefs=p.waitForResponse(r=>new URL(r.url()).pathname==='/api/v8/preferences'&&r.request().method()==='POST');
   await p.getByLabel('Γλώσσα',{exact:true}).selectOption('en');
   assert.equal((await prefs).status(),200);
   await p.getByRole('heading',{name:'Progress recovery (optional)',exact:true}).waitFor();
   await responsive(p,name+' English settings');
   await p.setViewportSize({width:1440,height:900});
   await p.getByRole('button',{name:'Create / replace code',exact:true}).click();
   const issued=p.locator('#issued-recovery');
   await issued.waitFor();
   const code=await issued.inputValue();
   assert.match(code,/^[a-f0-9]{64}$/);
   await screens('en',['Home','My profile','Team hub','Learn','Practice','Arena','Manual','Insights']);
   const {page:second}=await open();
   await second.getByLabel('Γλώσσα',{exact:true}).selectOption('en');
   await second.locator('details.recovery-panel summary').click();
   await second.locator('#recovery-code').fill(code);
   await second.getByRole('button',{name:'Recover',exact:true}).click();
   await second.locator('.app-shell').waitFor();
   assert.equal((await api(second,'me')).data.profile.id,id);
   assert.equal((await api(p,'me')).data.profile.id,id);
   assert.equal(f.db.prepare('SELECT count(*) n FROM players').get().n,1);
   console.log(JSON.stringify({result:'PASS',scenario:'v821-participant-audit',browser:name,widths,locales:['el','en'],routesPerLocale:9,optionalRecovery:true,retainedSession:true,production:false}));
   continue;
  }
  if(presentationOnly){
   const {page}=await open();
   const stale=/ΥΠΟΨΗΦΙΑ ΕΚΔΟΣΗ|RELEASE CANDIDATE|MULTIPLAYER CANDIDATE/i;
   async function clean(label){
    assert.doesNotMatch(await page.locator('main').innerText(),stale,label);
    await responsive(page,name+' '+label);
    await page.setViewportSize({width:1440,height:900});
   }
   await clean('entry');
   await login(page,'Δοκιμή',200);
   await page.locator('.app-shell').waitFor();
   await clean('dashboard');
   await page.getByRole('navigation',{name:'Κύρια πλοήγηση',exact:true}).getByRole('button',{name:/^Αρένα/}).click();
   await page.getByRole('heading',{name:'Station Arena',exact:true}).waitFor();
   assert.equal(await page.locator('main .eyebrow').innerText(),'ΠΟΛΛΟΙ ΠΑΙΚΤΕΣ');
   await clean('arena');
   console.log(JSON.stringify({result:'PASS',scenario:'v82-presentation',browser:name,widths,production:false}));
   continue;
  }
  const a=await open(),b=await open();
  const p=a.page;
  assert.equal(await p.locator('.entry-form input').count(),1);
  assert.equal(await p.locator('.entry-form input[type=password],#activation-invitation').count(),0);
  assert.equal(f.db.prepare('SELECT count(*) n FROM players').get().n,0);
  await responsive(p,name+' entry');
  await login(p,'Ελένη42',400);
  assert.equal(f.db.prepare('SELECT count(*) n FROM players').get().n,0);
  await Promise.all([login(p,'  Ελένη ',200),login(b.page,'ΕΛΕΝΗ',200)]);
  for(const x of [a,b])await x.page.locator('.app-shell').waitFor();
  const id=(await api(p,'me')).data.profile.id, other=(await api(b.page,'me')).data.profile.id;
  assert.notEqual(id,other);
  assert.equal(f.db.prepare('SELECT count(*) n FROM players').get().n,2);
  const c1=(await a.context.cookies()).find(c=>c.name==='__Host-sa_new_session'),c2=(await b.context.cookies()).find(c=>c.name==='__Host-sa_new_session');
  assert.ok(c1?.secure&&c1.httpOnly);assert.ok(c2?.secure&&c2.httpOnly);assert.notEqual(c1.value,c2.value);
  const local=await p.evaluate(()=>Object.fromEntries(Object.entries(localStorage)));
  assert.equal(local['station-arena-open:display'],'Ελένη');assert.ok(!JSON.stringify(local).includes(c1.value));
  await p.reload();await p.locator('.app-shell').waitFor();
  assert.equal((await api(p,'me')).data.profile.id,id);
  await responsive(p,name+' dashboard');
  const persisted=await a.context.storageState();
  await a.context.close();
  const reopened=await browser.newContext({ignoreHTTPSErrors:true,storageState:persisted});contexts.push(reopened);
  const returning=await reopened.newPage();await returning.goto(f.url);
  await returning.locator('.app-shell').waitFor();assert.equal((await api(returning,'me')).data.profile.id,id);
  const code=await returning.evaluate(async()=>await (await fetch('/api/recovery/issue',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).json());
  assert.match(code.code,/^[a-f0-9]{64}$/);
  await returning.evaluate(async()=>await fetch('/api/logout',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}));
  await returning.reload();await returning.locator('#player-name').waitFor();
  assert.equal((await api(returning,'me')).status,401);
  const replacement=await open();
  await replacement.page.getByText('Ανάκτηση υπάρχοντος προφίλ (προαιρετικό)',{exact:true}).click();
  await replacement.page.locator('#recovery-code').fill(code.code);
  await replacement.page.getByRole('button',{name:'Ανάκτηση',exact:true}).click();
  await replacement.page.locator('.app-shell').waitFor();
  assert.equal((await api(replacement.page,'me')).data.profile.id,id);
  assert.equal(f.db.prepare('SELECT count(*) n FROM players').get().n,2);
  const pwa=await browser.newContext({viewport:{width:375,height:844},serviceWorkers:'allow'});contexts.push(pwa);
  let shell=await pwa.newPage();await shell.goto(f.pwa);await shell.locator('#player-name').waitFor();
  const appManifest=await shell.evaluate(async()=>await (await fetch('/manifest.webmanifest')).json());
  assert.equal(appManifest.display,'standalone');assert.equal(appManifest.scope,'/');
  await shell.waitForFunction(async()=>!!(await navigator.serviceWorker.getRegistration('/'))?.active);
  await shell.close();shell=await pwa.newPage();await shell.goto(f.pwa);
  await shell.waitForFunction(()=>!!navigator.serviceWorker.controller);
  const offline=await shell.evaluate(async()=>{const keys=await caches.keys();return (await Promise.all(keys.map(async k=>(await (await caches.open(k)).keys()).map(r=>new URL(r.url).pathname)))).flat()});
  assert.ok(offline.includes('/offline.html'));assert.ok(!offline.some(x=>x.startsWith('/api/')));
  await pwa.setOffline(true);
  await shell.goto(f.pwa);
  assert.equal(await shell.locator('meta[name=sa-public-offline]').getAttribute('content'),'v7');
  assert.equal(await shell.evaluate(async()=>{try{await fetch('/api/login',{method:'POST',body:'{}'});return false;}catch{return true;}}),true);
  await pwa.setOffline(false);
  assert.equal(f.db.prepare('SELECT count(*) n FROM v8_activation_invitations').get().n,0);
  console.log(JSON.stringify({result:'PASS',scenario:'v82-browser-open-entry',browser:name,widths,sameNameSeparateProfiles:true,optionalRecovery:true,reopen:true,independentSessions:true,manifest:true,serviceWorkerActive:true,noPrivateCache:true,production:false}));
 }finally{for(const context of contexts)await context.close().catch(()=>{});await Promise.all([f.server,f.publicLoopback].map(server=>{server.closeAllConnections();return new Promise(ok=>server.close(ok));}));f.db.close();await browser.close()}
}
