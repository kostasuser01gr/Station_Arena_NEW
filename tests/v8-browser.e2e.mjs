import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync,statSync} from 'node:fs';
import {createServer} from 'node:https';
import {createServer as createLoopbackServer} from 'node:http';
import {Readable} from 'node:stream';
import {resolve,extname,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import worker from '../worker/index.mjs';
import {v8Api} from '../worker/v8-api.mjs';
import {v8Personal} from '../worker/v8-personal.mjs';
import {v8Team} from '../worker/v8-team.mjs';
import {v8Legacy} from '../worker/v8-legacy.mjs';
import {provisionRegistry} from '../worker/v8-registry.mjs';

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
  const env={DB:adapter(db),ASSETS:{async fetch(req){let pathname=decodeURIComponent(new URL(req.url).pathname);/* Authenticated fault-injection fixture deliberately has no service worker. Actual SW lifecycle is tested separately on trustworthy loopback. */if(pathname==='/sa-offline-sw.js')return new Response('Not found',{status:404});let file=resolve(root,'.'+pathname);if(file!==root&&!file.startsWith(root+sep))return new Response('Forbidden',{status:403});try{if(!statSync(file).isFile())file=resolve(root,'index.html')}catch{if(extname(file))return new Response('Not found',{status:404});file=resolve(root,'index.html')}return new Response(readFileSync(file),{headers:{'Content-Type':mime[extname(file)]||'application/octet-stream'}})}}};
  const roster=await provisionRegistry(env.DB,[{registryId:crypto.randomUUID(),displayName:'Demo',aliases:['Δοκιμή'],role:'operator',classification:'test',evidenceRef:'synthetic-fixture-only'},{registryId:crypto.randomUUID(),displayName:'Demo',aliases:['Δοκιμή'],role:'member',classification:'test',evidenceRef:'synthetic-fixture-only'}]);
  const server=createServer(tls,async(req,res)=>{try{const r=new Request('https://'+req.headers.host+req.url,{method:req.method,headers:req.headers,...(req.method==='POST'?{body:Readable.toWeb(req),duplex:'half'}:{})});const result=(await v8Api(r,env))??(await v8Personal(r,env))??(await v8Team(r,env))??(await v8Legacy(r,env))??await worker.fetch(r,env);res.writeHead(result.status,Object.fromEntries(result.headers));res.end(Buffer.from(await result.arrayBuffer()));}catch(e){res.writeHead(500);res.end('Test server failure');console.error(e)}});
  await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok)});
  return {db,server,roster,url:'https://127.0.0.1:'+server.address().port};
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
    console.log(JSON.stringify({browser:name,scenario:'v8-pwa-lifecycle',result:'PASS',actualController:true,offlinePublicOnly:true,privateCacheAbsent:true,mutationReplay:false,updateWaiting:true,oldCacheRetired:true,rollbackNetworkFirst:true,qualification:'secure loopback browser lifecycle; synthetic rollback HTML, not provider deployment'}));
  }finally{offline=false;await ctx.close();server.closeAllConnections();await new Promise(ok=>server.close(ok))}
}
const widths=[320,375,390,430,768,1024,1440,1920];
async function noOverflow(page,label){
  const v=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));
  assert.ok(v.scroll<=v.width+1,label+' horizontal overflow '+JSON.stringify(v));
}
async function responsive(page,label){for(const width of widths){await page.setViewportSize({width,height:900});await noOverflow(page,label+' '+width)}}

async function login(page,url,code){
 await page.goto(url);await page.locator('#player-name').waitFor();
 assert.equal(await page.locator('.entry-form input').count(),1);
 await page.locator('#player-name').fill('Δοκιμή');
 await page.getByRole('button',{name:'Συνέχεια',exact:true}).click();
 await page.locator('#activation-invitation').fill(code);
 await page.getByRole('button',{name:'Ενεργοποίηση προφίλ',exact:true}).click();
 await page.locator('.app-shell').waitFor();
 const session=(await page.context().cookies()).find(c=>c.name==='__Host-sa_new_session');assert.ok(session?.httpOnly&&session.secure);
 assert.equal(await page.evaluate(secret=>JSON.stringify({...localStorage,...sessionStorage}).includes(secret),code),false);
}
async function nav(page,name){const n=page.viewportSize().width<=760?'Mobile navigation':'Primary';await page.getByRole('navigation',{name:n,exact:true}).getByRole('button',{name,exact:true}).click()}
async function request(page,path,body){return page.evaluate(async({path,body})=>{const r=await fetch('/api/'+path,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:r.status,data:await r.json()}},{path,body})}
for(const [name,engine] of [['chromium',chromium],['webkit',webkit]]){
 const b=await engine.launch({headless:true}),f=await fixture();const contexts=[];
 try{
  const open=async()=>{const c=await b.newContext({ignoreHTTPSErrors:true,viewport:{width:1440,height:900},reducedMotion:'reduce'});contexts.push(c);const p=await c.newPage();p.setDefaultTimeout(20000);return p};
  const operator=await open(),member=await open();await login(operator,f.url,f.roster.issued[0].code);await login(member,f.url,f.roster.issued[1].code);
  await nav(operator,'Προφίλ');await operator.locator('.v8-profile').waitFor();await responsive(operator,name+' profile');
  await operator.locator('.top-actions .avatar').click();await operator.getByRole('heading',{name:'Προσωπικές προτιμήσεις',exact:true}).waitFor();
  await operator.getByLabel('Ημερήσιος στόχος').selectOption('12');await operator.waitForFunction(async()=> (await (await fetch('/api/v8/preferences')).json()).dailyGoal===12);
  await operator.getByRole('button',{name:'Δημιουργία / αντικατάσταση',exact:true}).click();await operator.locator('#issued-recovery').waitFor();const code=await operator.locator('#issued-recovery').inputValue();
  const recovered=await open();await recovered.goto(f.url);await recovered.locator('.recovery-panel summary').click();await recovered.locator('#recovery-code').fill(code);await recovered.getByRole('button',{name:'Ανάκτηση',exact:true}).click();await recovered.locator('.app-shell').waitFor();
  assert.equal((await request(recovered,'v8/preferences')).data.dailyGoal,12);
  assert.equal((await request(recovered,'me')).data.profile.id,(await request(operator,'me')).data.profile.id);
  const op={operationId:crypto.randomUUID(),category:null,review:false,spaced:false},p=await request(recovered,'practice/new',op);assert.equal(p.status,200);
  await recovered.reload();await recovered.locator('.app-shell').waitFor();await nav(recovered,'Προφίλ');await recovered.getByRole('button',{name:'Συνέχεια εξάσκησης',exact:true}).waitFor();await recovered.getByRole('button',{name:'Συνέχεια εξάσκησης',exact:true}).click();await recovered.locator('.answers button').first().waitFor();
  assert.equal((await request(recovered,'v8/practice/resume')).data.practice.id,p.data.id);
  await request(recovered,'practice/answer',{id:p.data.id,option:'a'}).then(x=>assert.equal(x.status,200));await nav(recovered,'Προφίλ');await recovered.locator('.v8-history article').first().waitFor();assert.equal((await request(member,'v8/history')).data.items.length,0);
  const item=await request(operator,'v8/team/items',{operationId:crypto.randomUUID(),kind:'challenge',title:'Synthetic challenge',description:'Browser fixture',target:2});assert.equal(item.status,200);
  await nav(member,'Ομάδα');await member.getByRole('button',{name:'Προκλήσεις & στόχοι',exact:true}).click();await member.getByRole('heading',{name:'Synthetic challenge'}).waitFor();
  await member.getByRole('button',{name:'Συμμετοχή',exact:true}).click();await member.getByRole('button',{name:'Καταχώριση ολοκλήρωσης',exact:true}).click();await member.getByText('Ολοκληρώθηκε',{exact:true}).waitFor();await responsive(member,name+' team');
  const team=(await request(member,'v8/team')).data;assert.equal(team.viewer.role,'member');assert.equal(team.analytics.suppressed,true);assert.equal(team.feed.length,0);assert.equal(team.items[0].completed,1);
  console.log(JSON.stringify({result:'PASS',scenario:'v8-browser',browser:name,activation:true,recovery:true,preferences:true,practiceResume:true,privateHistory:true,teamCompletion:true,responsiveWidths:widths,production:false}));
 }finally{for(const c of contexts)await c.close();f.server.closeAllConnections();await new Promise(ok=>f.server.close(ok));f.db.close()}
 try{await checkPwaLifecycle(b,name)}finally{await b.close()}
}
