// Actual React build + managed candidate gateway + isolated Workerd D1 and DO.
// All deadline acceleration is inside the ephemeral database, not an app endpoint.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync,readdirSync,existsSync,statSync} from 'node:fs';
import {resolve,extname,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {migrationStatements} from '../integration/v7-migrations.mjs';

const {Miniflare,convertV4MiniflareOptions,Response:MFResponse}=await import(pathToFileURL(process.env.SA_MINIFLARE_MODULE).href);
const {chromium,webkit}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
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
async function testBrowser(engineName,engine){
 const mf=new Miniflare(convertV4MiniflareOptions({
  host:'127.0.0.1',port:0,https:true,
  modules:files.map(path=>({type:'ESModule',path:resolve(path),contents:readFileSync(path,'utf8')})),modulesRoot:resolve('.'),
  compatibilityDate:'2026-07-30',bindings:{SA_ARENA_MODEL:'1'},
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
  browser=await engine.launch({headless:true,...(engineName==='chromium'&&process.env.SA_CHROMIUM_PATH?{executablePath:process.env.SA_CHROMIUM_PATH,args:['--no-sandbox']}:{})});

  const origin=(await mf.ready).origin;
  const actors=[],errors=[];
  const request=(page,path,body)=>page.evaluate(async ({path,body})=>{const r=await fetch('/api/'+path,{method:body===undefined?'GET':'POST',headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,data:await r.json()}},{path,body});
  const base='v8/arena-invitations';
  const emit=(stage,data={})=>console.log(JSON.stringify({scope:'ISOLATED_INVITATIONS',stage,...data}));
  const make=async i=>{
   const context=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:1440,height:900},serviceWorkers:'block'});
   const page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));
   await register(page,origin,false,'Invite'+String.fromCharCode(65+i));
   const id=(await request(page,'me')).data.profile.id;
   return {page,context,id};
  };
  for(let i=0;i<25;i+=5)actors.push(...await Promise.all(Array.from({length:5},(_,k)=>make(i+k))));
  const [owner,selected,other,offline,...rest]=actors;
  assert.equal(new Set(actors.map(a=>a.id)).size,25);
  // Only test fixture data changes; do not change production visibility.
  await run('UPDATE v8_preferences SET share_contributions=1 WHERE player_id=?',selected.id);
  // The target selector must respect private directory settings. The test
  // inserts a preferences row only if registration did not initialize one.
  await run('INSERT OR IGNORE INTO v8_preferences(player_id,share_contributions) VALUES(?,1)',selected.id);
  await navigateArena(owner.page,false);await button(owner.page,'Νέο δωμάτιο').click();
  await owner.page.locator('.room-code').waitFor();
  const code=(await owner.page.locator('.room-code').innerText()).trim();
  assert.match(code,/^[a-f0-9]{24}$/);
  await button(owner.page,'Προσκάλεσε συμμετέχοντες').click();
  await heading(owner.page,'Δωμάτιο '+code).waitFor();
  const roomPath=base+'/room/'+code;
  const hostView=await request(owner.page,roomPath);
  assert.equal(hostView.status,200);assert.equal(hostView.data.directory.length,1);assert.equal(hostView.data.directory[0].id,selected.id);
  assert.equal((await request(other.page,roomPath)).status,403);
  const epoch=hostView.data.epoch;
  assert.equal((await request(owner.page,roomPath,{audience:'selected',epoch,recipients:[other.id]})).status,403);
  await owner.page.getByRole('radio',{name:'Επιλογή συμμετεχόντων'}).check();
  await owner.page.getByRole('checkbox',{name:'InviteB'}).check();
  await button(owner.page,'Αποστολή προσκλήσεων').click();
  await owner.page.getByText('Νέες προσκλήσεις: 1',{exact:true}).waitFor();
  await selected.page.getByRole('heading',{name:'Σε προσκαλεί σε αγώνα'}).waitFor({timeout:15000});
  const target=(await request(selected.page,base)).data.items;
  assert.equal(target.length,1);assert.equal((await request(other.page,base)).data.items.length,0);
  assert.equal((await request(other.page,base+'/'+target[0].id+'/accept',{})).status,404);
  await button(selected.page,'Συμμετοχή').click();await heading(selected.page,'Δωμάτιο '+code).waitFor();
  assert.equal((await request(selected.page,base)).data.items.length,0);
  assert.equal((await first('SELECT count(*) n FROM arena_lobby_members WHERE lobby_code=?',code)).n,2);
  await owner.page.getByText('Στάλθηκαν: 1 · Συμμετοχές: 1 · Εκκρεμούν: 0 · Απορρίφθηκαν: 0',{exact:true}).waitFor();
  assert.equal((await request(selected.page,'recovery/status')).data.enabled,false);
  const recovery=await request(selected.page,'recovery/issue',{});assert.equal(recovery.status,200);assert.equal((await request(selected.page,'recovery/status')).data.enabled,true);
  assert.equal((await request(selected.page,'recovery/revoke',{})).status,200);assert.equal((await request(selected.page,'recovery/status')).data.enabled,false);
  emit('TARGETED',{selected:1,otherExcluded:true,oneClickJoin:true,unauthorizedDenied:true,automaticHostStatus:true,recoveryStatus:true});
  await offline.context.setOffline(true);
  await owner.page.getByRole('radio',{name:'Όλοι οι επιλέξιμοι συμμετέχοντες'}).check();
  await button(owner.page,'Αποστολή προσκλήσεων').click();
  await owner.page.getByText('Νέες προσκλήσεις: 23',{exact:true}).waitFor();
  await Promise.all([other,...rest].map(async a=>await a.page.getByRole('heading',{name:'Σε προσκαλεί σε αγώνα'}).waitFor({timeout:20000})));
  await button(owner.page,'Αποστολή προσκλήσεων').click();await owner.page.getByText('Νέες προσκλήσεις: 0',{exact:true}).waitFor();
  assert.equal((await first('SELECT count(*) n FROM arena_invitations WHERE lobby_code=?',code)).n,24);
  await offline.context.setOffline(false);
  await offline.page.getByRole('heading',{name:'Σε προσκαλεί σε αγώνα'}).waitFor({timeout:20000});
  emit('BROADCAST',{uniqueInvitations:24,offlineRecovered:true,dedup:true});
  await Promise.all([other,offline,...rest].map(async a=>{await button(a.page,'Συμμετοχή').click();await heading(a.page,'Δωμάτιο '+code).waitFor({timeout:30000})}));
  await owner.page.getByText(/^Εγγεγραμμένα μέλη: 25 · Έτοιμοι τώρα: 0$/).waitFor({timeout:30000});
  assert.equal((await first('SELECT count(*) n FROM arena_lobby_members WHERE lobby_code=?',code)).n,25);
  assert.equal((await first("SELECT count(*) n FROM arena_invitations WHERE lobby_code=? AND state='accepted'",code)).n,24);
  await owner.page.getByText('Στάλθηκαν: 24 · Συμμετοχές: 24 · Εκκρεμούν: 0 · Απορρίφθηκαν: 0',{exact:true}).waitFor();
  await Promise.all(actors.map(a=>button(a.page,'Είμαι έτοιμος/η').click()));
  await owner.page.getByText(/^Εγγεγραμμένα μέλη: 25 · Έτοιμοι τώρα: 25$/).waitFor();
  await button(owner.page,'Έναρξη αγώνα').click();await button(owner.page,'Άνοιγμα γύρου').waitFor();
  await button(owner.page,'Άνοιγμα γύρου').click();
  await Promise.all(actors.map(a=>heading(a.page,'Γύρος 1').waitFor()));
  // Independent room for race and revocation tests; never touch production.
  const second=await request(other.page,'rooms/create',{operationId:randomUUID()});assert.equal(second.status,200);
  const secondCode=second.data.id;assert.match(secondCode,/^[a-f0-9]{24}$/);assert.notEqual(secondCode,code);
  assert.equal((await request(other.page,'v8/arena-lobbies/'+secondCode+'/adopt',{})).status,200);
  await run('INSERT OR IGNORE INTO v8_preferences(player_id,share_contributions) VALUES(?,1)',offline.id);
  await run('UPDATE v8_preferences SET share_contributions=1 WHERE player_id=?',offline.id);
  const secondPath=base+'/room/'+secondCode,secondView=await request(other.page,secondPath);assert.equal(secondView.status,200);
  const sent=await request(other.page,secondPath,{audience:'selected',epoch:secondView.data.epoch,recipients:[selected.id,offline.id]});
  assert.equal(sent.status,200);assert.equal(sent.data.newInvitations,2);
  const inviteFor=async a=>(await request(a.page,base)).data.items.find(x=>x.code===secondCode);
  const firstInvite=await inviteFor(selected);assert.ok(firstInvite);
  assert.equal((await request(selected.page,base+'/'+firstInvite.id+'/dismiss',{})).status,200);
  assert.equal((await request(selected.page,base+'/'+firstInvite.id+'/accept',{})).status,404);
  assert.equal((await first('SELECT count(*) n FROM arena_lobby_members WHERE lobby_code=? AND player_id=?',secondCode,selected.id)).n,0);
  const raced=await inviteFor(offline);assert.ok(raced);
  const concurrent=await Promise.all([request(offline.page,base+'/'+raced.id+'/accept',{}),request(offline.page,base+'/'+raced.id+'/dismiss',{})]);
  assert.deepEqual(concurrent.map(x=>x.status).sort(),[200,404]);
  const final=(await first('SELECT state FROM arena_invitations WHERE id=?',raced.id)).state;
  assert.equal((await first('SELECT count(*) n FROM arena_lobby_members WHERE lobby_code=? AND player_id=?',secondCode,offline.id)).n,final==='accepted'?1:0);
  assert.equal((await request(other.page,secondPath)).data.stats.sent,2);
  // Raw socket remains open independently of React, proving server-side logout revocation.
  const closed=await selected.page.evaluate(async()=>{
   const u=new URL('/api/v8/arena-invitations/events',location.href);u.protocol='wss:';
   const ws=new WebSocket(u);
   await new Promise((ok,bad)=>{const t=setTimeout(()=>bad(Error('inbox open timeout')),5000);ws.onopen=()=>{clearTimeout(t);ok()};ws.onerror=()=>{clearTimeout(t);bad(Error('inbox open error'))}});
   const completion=new Promise(resolve=>{ws.onclose=e=>resolve(e.code);setTimeout(()=>resolve(-1),10000)});
   const response=await fetch('/api/logout',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
   return {http:response.status,close:await completion};
  });
  assert.equal(closed.http,200);assert.equal(closed.close,1008);
  assert.equal((await request(selected.page,base)).status,401);
  assert.deepEqual(errors,[]);
  emit('RELIABILITY',{acceptDismissAtomic:true,dismissalNoMembership:true,logoutInboxRevoked:true,production:false});
  emit('PASS',{participants:25,oneClickJoins:24,ready:25,firstRound:true,production:false});
 }finally{if(browser)await browser.close();await mf.dispose();}
}
await testBrowser('chromium',chromium);
