import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync,statSync} from 'node:fs';
import {createServer} from 'node:https';
import {Readable} from 'node:stream';
import {resolve,extname,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import worker,{hash} from '../worker/index.mjs';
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
  // Establish already-authenticated synthetic browser sessions in an isolated
  // fixture; this is not initial enrollment or a production provisioning path.
  const sessions=[];
  for(const entry of roster.issued){
    const secret=crypto.randomUUID().replace(/-/g,'')+crypto.randomUUID().replace(/-/g,''),id=entry.playerId;
    db.prepare("UPDATE v8_participant_registry SET state='active',activated_at=? WHERE player_id=?").run(Date.now(),id);
    db.prepare('DELETE FROM v8_activation_invitations WHERE player_id=?').run(id);
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(await hash(secret),id,Date.now()+86400000);
    sessions.push({id,secret});
  }
  const item=crypto.randomUUID().replace(/-/g,'');
  db.prepare("INSERT INTO v8_team_items(id,audience,kind,title,description,target,creator_id,create_hash,created_at) VALUES(?,'test','goal','Synthetic shared objective','Fixture only',2,?,?,?)").run(item,sessions[0].id,'a'.repeat(64),Date.now());
  const server=createServer(tls,async(req,res)=>{try{const r=new Request('https://'+req.headers.host+req.url,{method:req.method,headers:req.headers,...(req.method==='POST'?{body:Readable.toWeb(req),duplex:'half'}:{})});const result=(await v8Api(r,env))??(await v8Personal(r,env))??(await v8Team(r,env))??(await v8Legacy(r,env))??await worker.fetch(r,env);res.writeHead(result.status,Object.fromEntries(result.headers));res.end(Buffer.from(await result.arrayBuffer()));}catch(e){res.writeHead(500);res.end('Test server failure');console.error(e)}});
  await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok)});
  return {db,server,sessions,item,url:'https://127.0.0.1:'+server.address().port};
}
const widths=[320,375,390,430,768,1024,1440,1920];
async function noOverflow(page,label){
  const v=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));
  assert.ok(v.scroll<=v.width+1,label+' horizontal overflow '+JSON.stringify(v));
}
async function responsive(page,label){for(const width of widths){await page.setViewportSize({width,height:900});await noOverflow(page,label+' '+width)}}


async function api(page,path,body){return page.evaluate(async({path,body})=>{const r=await fetch('/api/'+path,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:r.status,data:await r.json()}},{path,body})}
for(const [name,engine] of [['chromium',chromium],['webkit',webkit]]){
 const browser=await engine.launch({headless:true}),f=await fixture(),contexts=[];
 try{
  const open=async()=>{const c=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:1440,height:900},reducedMotion:'reduce'});contexts.push(c);const page=await c.newPage();page.setDefaultTimeout(20000);return {c,page}};
  const fresh=await open(),p=fresh.page;await p.goto(f.url);await p.locator('#player-name').waitFor();
  assert.equal(await p.locator('.entry-form input').count(),1);assert.equal(await p.locator('#activation-invitation').count(),0);
  assert.equal(await p.locator('.entry-form input[type=password]').count(),0);assert.equal(await p.locator('.entry-panel>.recovery-panel').count(),1);
  await responsive(p,name+' first name entry');await p.locator('#player-name').fill('DÉMO');
  const response=p.waitForResponse(r=>new URL(r.url()).pathname==='/api/login');
  await p.getByRole('button',{name:'Συνέχεια',exact:true}).click();
  assert.equal((await response).status(),401);await p.locator('.field-error[role=alert]').waitFor();
  assert.equal(await p.locator('.entry-form input').count(),1);assert.equal(await p.locator('.app-shell').count(),0);
  assert.equal((await fresh.c.cookies()).some(c=>c.name==='__Host-sa_new_session'),false);
  assert.equal(f.db.prepare('SELECT count(*) n FROM sessions').get().n,2);
  assert.equal(f.db.prepare('SELECT count(*) n FROM players').get().n,2);
  for(const [i,s] of f.sessions.entries()){
   const x=await open();await x.c.addCookies([{name:'__Host-sa_new_session',value:s.secret,url:f.url,secure:true,httpOnly:true,sameSite:'Strict'}]);await x.page.goto(f.url);
   await x.page.locator('.app-shell').waitFor();assert.equal(await x.page.locator('#player-name').count(),0);
   assert.equal((await api(x.page,'me')).data.profile.id,s.id);
   await x.page.reload();await x.page.locator('.app-shell').waitFor();
   assert.equal((await api(x.page,'me')).data.profile.id,s.id);
   await x.page.getByRole('navigation',{name:'Primary',exact:true}).getByRole('button',{name:'Ομάδα',exact:true}).click();
   await x.page.locator('.v8-team-tabs').waitFor();
   assert.equal(await x.page.getByRole('heading',{name:'Διαχείριση κοινών δραστηριοτήτων',exact:true}).count(),0);
   await x.page.getByRole('button',{name:'Προκλήσεις & στόχοι',exact:true}).click();
   await x.page.getByRole('heading',{name:'Synthetic shared objective',exact:true}).waitFor();
   assert.equal(await x.page.getByRole('button',{name:'Κλείσιμο',exact:true}).count(),0);
   assert.equal((await api(x.page,'v8/team')).data.viewer.role,'member');
   assert.equal((await api(x.page,'v8/team/items',{operationId:crypto.randomUUID(),kind:'announcement',title:'Synthetic forbidden',description:'',target:0})).status,403);
   assert.equal((await api(x.page,'v8/team/items/'+f.item+'/close',{operationId:crypto.randomUUID(),expectedRevision:0})).status,403);
   await x.page.getByRole('button',{name:'Συμμετοχή',exact:true}).click();await x.page.getByRole('button',{name:'Καταχώριση ολοκλήρωσης',exact:true}).click();
   await x.page.getByText('Ολοκληρώθηκε',{exact:true}).waitFor();
   await responsive(x.page,name+' team '+i);
   assert.equal((await api(x.page,'me')).data.totals.xp,0);
   const other=f.sessions[1-i];
   await x.page.goto(f.url+'/#invite='+'a'.repeat(64));await x.page.waitForFunction(()=>location.hash==='');assert.equal((await api(x.page,'me')).data.profile.id,s.id);
   assert.notEqual(s.id,other.id);
  }
  assert.equal(f.db.prepare('SELECT count(*) n FROM v8_team_items').get().n,1);
  assert.equal(f.db.prepare('SELECT count(*) n FROM v8_team_participation WHERE completed_at IS NOT NULL').get().n,2);
  assert.equal(f.db.prepare('PRAGMA foreign_key_check').all().length,0);
  console.log(JSON.stringify({result:'PASS',scenario:'owner-correction-browser',browser:name,firstNameOnlyForm:true,unrecognizedDeviceFailClosed:true,noMandatoryInvitationForm:true,existingSessionContinuity:true,participantAdminDenied:true,equalCollaboration:true,privateProfileIsolation:true,viewportWidths:widths,production:false,qualification:'Synthetic established sessions; initial enrollment and positive admin authorization are not tested or claimed.'}));
 }finally{for(const c of contexts)await c.close();f.server.closeAllConnections();await new Promise(ok=>f.server.close(ok));f.db.close();await browser.close()}
}
