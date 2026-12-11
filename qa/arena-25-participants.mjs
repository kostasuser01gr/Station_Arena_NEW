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
  for(let i=0;i<8;i++)await run('INSERT INTO questions VALUES(?,?,?,?,?,?,?,?,?)','testq'+i,'synthetic',1,JSON.stringify({en:'Synthetic question',el:'Συνθετική ερώτηση'}),JSON.stringify([{id:'a',text:{en:'Option A',el:'Επιλογή Α'}},{id:'b',text:{en:'Option B',el:'Επιλογή Β'}}]),'a',JSON.stringify({en:'Synthetic',el:'Συνθετική'}),'SYNTHETIC',1);
  browser=await engine.launch({headless:true,...(engineName==='chromium'&&process.env.SA_CHROMIUM_PATH?{executablePath:process.env.SA_CHROMIUM_PATH,args:['--no-sandbox']}:{})});

  const origin=(await mf.ready).origin;
  const agents=[], faults=[],rounds=[];
  const snap=async (page,path)=>page.evaluate(async p=>{
   const r=await fetch(p,{cache:'no-store'});if(!r.ok)throw Error('Snapshot '+r.status);return r.json();
  },path);
  const parallel=async (items,fn)=>Promise.all(items.map(fn));
  const emit=(stage,info={})=>console.log(JSON.stringify({scope:'ISOLATED_WORKERD_UI',stage,...info}));
  // Create independent browser contexts; never share credentials or sessions.
  for(let i=0;i<25;i++){
   const context=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:1440,height:900},serviceWorkers:'block'});
   const page=await context.newPage();page.setDefaultTimeout(45000);
   page.on('pageerror',e=>faults.push({agent:i,message:e.message}));
   agents.push({i,context,page,name:'Synthetic'+String.fromCharCode(65+i)});
  }
  for(let i=0;i<25;i+=5)await parallel(agents.slice(i,i+5),async a=>{
   await register(a.page,origin,false,a.name);
   a.id=(await snap(a.page,'/api/me')).profile.id;
   await navigateArena(a.page,false);
  });
  assert.equal(new Set(agents.map(a=>a.id)).size,25);
  emit('REGISTERED',{clients:25,distinctProfiles:25});
  const host=agents[0].page;
  await button(host,'Νέο δωμάτιο').click();
  await host.locator('.room-code').waitFor();
  const code=(await host.locator('.room-code').innerText()).trim();
  assert.match(code,/^[a-f0-9]{24}$/);
  await button(host,'Μόνιμο δωμάτιο').click();
  await heading(host,'Δωμάτιο '+code).waitFor();
  const lobby='/api/v8/arena-lobbies/'+code;
  emit('ROOM_CREATED',{generatedByUI:true});
  await parallel(agents.slice(1),async ({page})=>{
   await page.getByLabel('Κωδικός μόνιμου δωματίου',{exact:true}).fill(code);
   await button(page,'Άνοιγμα δωματίου').click();
   await button(page,'Είσοδος στο δωμάτιο').click();
   await heading(page,'Αναμονή ετοιμότητας').waitFor();
  });
  await parallel(agents,async ({page})=>page.getByText(/^Εγγεγραμμένα μέλη: 25 · Έτοιμοι τώρα: 0$/).waitFor());
  assert.equal((await first('SELECT count(*) n FROM arena_lobby_members WHERE lobby_code=?',code)).n,25);
  emit('JOINED',{members:25});
  const ready=async()=>{
   await parallel(agents,async ({page})=>{
    await button(page,'Είμαι έτοιμος/η').click();
    await button(page,'Έχεις δηλώσει ετοιμότητα').waitFor();
   });
   await host.getByText(/^Εγγεγραμμένα μέλη: 25 · Έτοιμοι τώρα: 25$/).waitFor();
  };
  await ready();
  emit('READY',{clients:25});
  await button(host,'Έναρξη αγώνα').click();
  await button(host,'Άνοιγμα γύρου').waitFor();
  await button(host,'Άνοιγμα γύρου').click();
  let matchId;
  for(let round=1;round<=5;round++){
   await parallel(agents,async ({page})=>heading(page,'Γύρος '+round).waitFor());
   const current=await snap(host,lobby);
   assert.equal(current.round,round);assert.equal(current.code,code);
   if(round===1)matchId=current.matchId;
   assert.equal(current.matchId,matchId);
   assert.equal((await first('SELECT count(*) n FROM members WHERE room_id=?',matchId)).n,25);
   const started=performance.now();
   await parallel(agents,async a=>{
    await button(a.page,'Προβολή αγώνα').click();
    await a.page.getByText('Ζωντανός συγχρονισμός',{exact:true}).waitFor();
    const answer=(a.i+round)%3!==0?'Επιλογή Α':'Επιλογή Β';
    await a.page.locator('.answers button').filter({hasText:answer}).click();
    const ack=a.page.waitForResponse(r=>new URL(r.url()).pathname==='/api/rooms/'+matchId+'/answer'&&r.request().method()==='POST');
    await button(a.page,'Υποβολή').click();
    const response=await ack;assert.equal(response.status(),200);
    assert.equal((await response.json()).accepted,true);
    await button(a.page,'Καταχωρήθηκε').waitFor();
   });
   const row=await first('SELECT count(*) n, count(DISTINCT player_id) players, sum(correct) correct, sum(points) points FROM attempts WHERE room_id=? AND round=?',matchId,round);
   const expected=agents.filter(a=>(a.i+round)%3!==0).length;
   assert.equal(row.n,25);assert.equal(row.players,25);assert.equal(row.correct,expected);assert.equal(row.points,expected*120);
   rounds.push({round,answers:row.n,correct:row.correct,points:row.points,submissionWallMs:Math.round(performance.now()-started)});
   emit('ROUND_ANSWERED',rounds.at(-1));
   // Natural 45-second deadline; no SQL writes, clock acceleration or direct mutation calls.
   await parallel(agents,async ({page})=>heading(page,'Ανασκόπηση γύρου').waitFor({timeout:75000}));
   if(round===2){
    const a=agents[7], before=(await snap(a.page,'/api/me')).profile.id;
    await a.context.setOffline(true);
    await a.page.getByText('Εκτός σύνδεσης. Θα ανακτηθεί το ίδιο δωμάτιο μόλις επιστρέψει το δίκτυο.',{exact:true}).waitFor();
    await delay(1200);await a.context.setOffline(false);
    await heading(a.page,'Ανασκόπηση γύρου').waitFor();
    await a.page.reload();await a.page.locator('.app-shell').waitFor();
    await navigateArena(a.page,false);
    await heading(a.page,'Δωμάτιο '+code).waitFor();
    await heading(a.page,'Ανασκόπηση γύρου').waitFor();
    assert.equal((await snap(a.page,'/api/me')).profile.id,before);
    assert.equal((await snap(a.page,lobby)).matchId,matchId);
    emit('RECONNECT',{sameIdentity:true,sameRoom:true,sameMatch:true});
   }
   await button(host,round===5?'Ολοκλήρωση αγώνα':'Επόμενος γύρος').click();
  }
  await parallel(agents,async ({page})=>heading(page,'Ο αγώνας ολοκληρώθηκε').waitFor());
  const total=await first('SELECT count(*) n,count(DISTINCT player_id) players,sum(points) points FROM attempts WHERE room_id=?',matchId);
  assert.equal(total.n,125);assert.equal(total.players,25);
  const expectedScores=new Map(agents.map(a=>[a.id,Array.from({length:5},(_,k)=>(a.i+k+1)%3!==0?120:0).reduce((x,y)=>x+y,0)]));
  const audit=(await db.prepare('SELECT player_id,count(*) n,sum(points) points FROM attempts WHERE room_id=? GROUP BY player_id').bind(matchId).all()).results;
  assert.equal(audit.length,25);
  for(const a of audit){assert.equal(a.n,5);assert.equal(a.points,expectedScores.get(a.player_id));}
  await parallel(agents,async ({page})=>{
   await button(page,'Προβολή αποτελεσμάτων').click();
   await heading(page,'Ο αγώνας ολοκληρώθηκε').waitFor();
   const scores=await snap(page,'/api/rooms/'+matchId);
   assert.equal(scores.status,'finished');assert.equal(scores.players.length,25);
   for(const a of scores.players)assert.equal(a.points,expectedScores.get(a.id));
   await button(page,'Επιστροφή').click();
   await heading(page,'Ο αγώνας ολοκληρώθηκε').waitFor();
  });
  emit('RESULTS',{answers:125,players:25,allScoreboardsEqual:true,exactPoints:total.points});
  await ready();
  await button(host,'Νέος αγώνας στο ίδιο δωμάτιο').click();
  await button(host,'Άνοιγμα γύρου').waitFor();
  const rematch=await snap(host,lobby);
  assert.equal(rematch.code,code);assert.notEqual(rematch.matchId,matchId);
  assert.equal((await first('SELECT count(*) n FROM attempts WHERE room_id=?',matchId)).n,125);
  assert.deepEqual(faults,[]);
  emit('PASS',{clients:25,rounds:5,answers:125,stableRoomCode:true,rematch:true,production:false,roundDetails:rounds});
 }finally{if(browser)await browser.close();await mf.dispose();}
}
await testBrowser('chromium',chromium);
