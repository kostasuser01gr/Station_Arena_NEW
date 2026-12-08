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
  const owner=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:1440,height:900}});
  const guest=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:390,height:850}});
  const host=await owner.newPage(),participant=await guest.newPage(),errors=[],jsFaults=[],failedOfflineReads=[];
  let lobbyPushes=0,lobbyReads=0,lobbyPresenceWrites=0,offlineTransition=false,lobbyUrl=null;
  for(const page of [host,participant]){
   await page.exposeFunction('auditManagedJsFault',kind=>jsFaults.push(kind));
   await page.addInitScript(()=>{
    window.addEventListener('error',event=>{if(event.message)void window.auditManagedJsFault('uncaught error');});
    window.addEventListener('unhandledrejection',()=>void window.auditManagedJsFault('unhandled rejection'));
   });
  }
  participant.on('requestfailed',request=>{
   if(offlineTransition&&request.method()==='GET'&&request.url()===lobbyUrl)
    failedOfflineReads.push({at:performance.now(),url:request.url()});
  });
  participant.on('websocket',socket=>{
   if(!/\/arena-lobbies\/[0-9a-f]{24}\/events$/.test(socket.url()))return;
   socket.on('framereceived',({payload})=>{
    try{if(JSON.parse(String(payload)).kind==='lobby-dirty')lobbyPushes++;}catch{}
   });
  });
  participant.on('request',req=>{
   const path=new URL(req.url()).pathname;
   if(req.method()==='GET'&&/\/arena-lobbies\/[0-9a-f]{24}$/.test(path))lobbyReads++;
   if(req.method()==='POST'&&path.endsWith('/presence'))lobbyPresenceWrites++;
  });
  for(const page of [host,participant]){
   page.setDefaultTimeout(12000);
   page.on('pageerror',error=>errors.push({page,offlineTransition,at:performance.now(),message:error.message}));
  }
  const origin=(await mf.ready).origin;
  await register(host,origin,false,'Δοκιμή');
  await register(participant,origin,true,'Synthetic');
  // New server profiles default to Greek, independent of the entry-screen setting.
  await participant.getByRole('button',{name:/^(Ρυθμίσεις προφίλ|Profile settings)$/}).click();
  await participant.getByRole('combobox',{name:/^(Γλώσσα|Language)$/}).selectOption('en');
  await heading(participant,'Personal preferences').waitFor();
  await navigateArena(host,false);
  await button(host,'Νέο δωμάτιο').click();
  await host.locator('.room-code').waitFor();
  const code=(await host.locator('.room-code').textContent()).trim();
  assert.match(code,/^[a-f0-9]{24}$/);
  await button(host,'Μόνιμο δωμάτιο').click();
  await heading(host,'Δωμάτιο '+code).waitFor();
  await navigateArena(participant,true);
  await participant.getByLabel('Persistent room code',{exact:true}).fill(code);
  await button(participant,'Open lobby').click();
  await heading(participant,'Room '+code).waitFor();
  await button(participant,'Join room').click();
  await heading(participant,'Waiting for readiness').waitFor();
  await participant.getByText(/^Registered members: 2 · Ready now: 0$/).waitFor();
  await host.getByText(/^Εγγεγραμμένα μέλη: 2 · Έτοιμοι τώρα: 0$/).waitFor();
  const membership='SELECT count(*) AS n FROM arena_lobby_presence WHERE lobby_code=?';
  await waitFor(async()=>(await first(membership,code)).n===2&&lobbyPushes>0,'browser presence leases and managed push connection');
  assert.equal(await button(host,'Έναρξη αγώνα').isDisabled(),true);
  assert.equal(await button(participant,'Start match').count(),0);
  await button(participant,'I’m ready').click();
  await button(participant,'You are ready').waitFor();
  await button(host,'Είμαι έτοιμος/η').click();
  const admission=host.waitForResponse(r=>new URL(r.url()).pathname==='/api/v8/arena-lobbies/'+code+'/rematch'&&r.request().method()==='POST');
  await button(host,'Έναρξη αγώνα').click();
  const rematch=await admission;
  assert.equal(rematch.status(),200,JSON.stringify(await rematch.json()));
  const prePushes=lobbyPushes,preReads=lobbyReads,prePresence=lobbyPresenceWrites;
  const openStarted=performance.now();
  await button(host,'Άνοιγμα γύρου').click();
  await heading(host,'Γύρος 1').waitFor();
  await host.getByRole('timer',{name:'Δευτερόλεπτα που απομένουν'}).waitFor();
  const path='/api/v8/arena-lobbies/'+code;
  lobbyUrl=new URL(path,origin).href;
  const snapshot=async page=>page.evaluate(async url=>{
   const res=await fetch(url,{cache:'no-store'});
   if(!res.ok)throw Error('Lobby snapshot returned '+res.status);
   return res.json();
  },path);
  const started=await snapshot(host);
  assert.equal(started.code,code);assert.notEqual(started.matchId,code);
  assert.equal(started.generation,1);
  const forceRefresh=async page=>page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  // Measure ordinary foreground propagation. No refresh, navigation, focus or injected event.
  await heading(participant,'Round 1').waitFor({timeout:2000});
  const naturalLobbyPropagationMs=Math.round(performance.now()-openStarted);
  assert.ok(naturalLobbyPropagationMs<=2000,'Natural lobby propagation must not wait for heartbeat');
  assert.ok(lobbyPushes>prePushes&&lobbyReads>preReads,'Socket event drove an authenticated snapshot read');
  const lobbyOpenReadRequests=lobbyReads-preReads;
  assert.ok(lobbyOpenReadRequests<=3,'Ready, start and open invalidations are bounded and may coalesce');
  assert.equal(lobbyPresenceWrites,prePresence,'Event delivery does not cause presence writes');
  await button(participant,'Open match').click();
  await participant.getByText('Live synchronization',{exact:true}).waitFor();
  assert.equal((await participant.locator('.room-code').textContent()).trim(),code,'Show the shareable lobby code, not the internal match ID');
  await button(participant,'Back').click();
  await heading(participant,'Room '+code).waitFor();
  offlineTransition=true;
  await guest.setOffline(true);
  await participant.getByText('Offline. The same room will be restored when your network returns.',{exact:true}).waitFor();
  // Expire only this in-memory fixture's first round, then apply the real authenticated
  // deadline transition. DO races are safe: an already-applied transition also qualifies.
  const expired=Date.now()-1;
  await run('UPDATE rooms SET deadline=? WHERE id=?',expired,started.matchId);
  await run('UPDATE arena_match_round_lifecycle SET deadline=? WHERE match_id=? AND round=1',expired,started.matchId);
  const status=await host.evaluate(async({path,matchId,op})=>(await fetch(path+'/round',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'deadline',matchId,operationId:op,round:1,generation:1})})).status,
   {path,matchId:started.matchId,op:randomUUID()});
  assert.ok([200,409].includes(status),'Authenticated deadline transition returned '+status);
  await forceRefresh(host);
  await heading(host,'Ο γύρος είναι σε παύση').waitFor();
  const before=await snapshot(host);
  assert.equal(before.phase,'paused');assert.equal(before.round,1);
  assert.equal(await button(host,'Συνέχιση ίδιου γύρου').isDisabled(),true);
  const onlineSnapshot=participant.waitForResponse(r=>r.ok()&&((r.url()===lobbyUrl&&r.request().method()==='GET')||(r.url()===lobbyUrl+'/presence'&&r.request().method()==='POST')));
  await guest.setOffline(false);
  offlineTransition=false;
  await heading(participant,'Round paused').waitFor();
  const recovered=await (await onlineSnapshot).json();
  assert.equal(recovered.code,code);assert.equal(recovered.matchId,started.matchId);
  assert.equal(recovered.phase,'paused');assert.equal(recovered.round,1);
  // Reload in the same browser context; no code entry, adopt or join may be required.
  await participant.reload();
  await participant.locator('.app-shell').waitFor();
  await navigateArena(participant,true);
  await heading(participant,'Room '+code).waitFor();
  await heading(participant,'Round paused').waitFor();
  await button(participant,'I’m ready').click();
  await button(participant,'You are ready').waitFor();
  await button(host,'Είμαι έτοιμος/η').click();
  const withdrawn=(await first('SELECT question_id FROM room_rounds WHERE room_id=? AND round=1',started.matchId)).question_id;
  await run('UPDATE questions SET enabled=0');
  const blockedResume=host.waitForResponse(r=>new URL(r.url()).pathname===path+'/round'&&r.request().method()==='POST');
  await button(host,'Συνέχιση ίδιου γύρου').click();
  const bankResponse=await blockedResume;
  assert.equal(bankResponse.status(),409);
  assert.equal((await bankResponse.json()).code,'QUESTION_BANK_UNAVAILABLE');
  await host.getByRole('alert').getByText('Δεν υπάρχει διαθέσιμη ερώτηση για αυτή την ενέργεια. Η εξέλιξη του αγώνα δεν άλλαξε.').waitFor();
  const blocked=await snapshot(host);
  assert.equal(blocked.phase,'paused');assert.equal(blocked.generation,1);
  assert.equal((await first('SELECT question_id FROM room_rounds WHERE room_id=? AND round=1',started.matchId)).question_id,withdrawn);
  await run('UPDATE questions SET enabled=1 WHERE id<>?',withdrawn);
  await button(host,'Συνέχιση ίδιου γύρου').click();
  const resumed=await snapshot(host);
  assert.equal(resumed.code,code);assert.equal(resumed.matchId,started.matchId);
  assert.equal(resumed.phase,'open');assert.equal(resumed.round,1);assert.equal(resumed.generation,2);
  assert.notEqual((await first('SELECT question_id FROM room_rounds WHERE room_id=? AND round=1',started.matchId)).question_id,withdrawn);
  assert.equal((await first('SELECT count(*) AS n FROM arena_matches WHERE lobby_code=? AND ordinal>1',code)).n,1);
  assert.equal((await first('SELECT count(*) AS n FROM attempts WHERE room_id=?',started.matchId)).n,0);
  await participant.evaluate(()=>sessionStorage.clear());
  await participant.reload();
  await participant.locator('.app-shell').waitFor();
  await navigateArena(participant,true);
  await button(participant,'My active lobbies').click();
  await button(participant,'Return to lobby '+code).click();
  await heading(participant,'Room '+code).waitFor();
  await participant.getByRole('navigation',{name:'Mobile navigation',exact:true}).getByRole('button',{name:'My profile',exact:true}).click();
  const timeline=participant.getByRole('heading',{name:'Activity timeline',exact:true}).locator('..');
  await timeline.getByRole('button',{name:'Resume',exact:true}).waitFor();
  await participant.evaluate(async()=>{
   const info=await (await fetch('/api/me',{cache:'no-store'})).json();
   sessionStorage.setItem('station-arena-open:managed-lobby:'+info.profile.id,'f'.repeat(24));
  });
  await timeline.getByRole('button',{name:'Resume',exact:true}).click();
  await heading(participant,'Room '+code).waitFor();
  // WebKit can forward the transport failure while deliberately disconnected as
  // a pageerror even when JS handled the fetch. Ignore only a one-to-one match
  // for this participant's exact failed snapshot, inside this offline window.
  // Never ignore actual uncaught script errors or unhandled rejections.
  assert.deepEqual(jsFaults,[],'Uncaught browser JS errors or unhandled promises');
  const unmatched=[];
  for(const error of errors){
   const match=engineName==='webkit'&&error.page===participant&&error.offlineTransition&&
    error.message==='Fetch API cannot load '+lobbyUrl+' due to access control checks.'?
    failedOfflineReads.findIndex(request=>request.url===lobbyUrl&&Math.abs(request.at-error.at)<1000):-1;
   if(match===-1)unmatched.push(error.message);
   else failedOfflineReads.splice(match,1);
  }
  assert.deepEqual(unmatched,[],'Unexpected browser page errors');
  console.log(JSON.stringify({scenario:'managed-arena-browser',engine:engineName,locales:['el','en'],naturalLobbyPropagationMs,lobbyOpenReadRequests,eventTriggeredPresenceWrites:0,restoreAfterStorageLoss:true,exactHistoryNavigation:true,readiness:true,emptyRoundPause:true,pausedWhenApprovedBankUnavailable:true,withdrawnQuestionReplacedWithinSameRound:true,reconnect:true,authoritativeSameLobbyAfterReconnect:true,matchedOfflineTransportDiagnostics:errors.length,exactRoomReload:true,sameRoundGeneration:2,stableShareCode:true,production:false,result:'PASS'}));
 }finally{if(browser)await browser.close();await mf.dispose();}
}
for(const [name,engine] of [['chromium',chromium],['webkit',webkit]])
 if(!process.env.SA_BROWSER_ENGINE||process.env.SA_BROWSER_ENGINE===name)await testBrowser(name,engine);
