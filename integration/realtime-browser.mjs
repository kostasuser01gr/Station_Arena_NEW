import {migrationStatements} from './v7-migrations.mjs';
// Real React build + real production gateway + SQLite-backed DO in workerd.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync,readdirSync,existsSync,statSync} from 'node:fs';
import {resolve,extname,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
const {Miniflare,convertV4MiniflareOptions,Response:MFResponse}=await import(pathToFileURL(process.env.SA_MINIFLARE_MODULE).href);
const {chromium,webkit}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const files=['integration/arena-model-fixture.mjs',...readdirSync('worker').filter(p=>p.endsWith('.mjs')).map(p=>'worker/'+p)],root=resolve('dist');
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2'};
const mf=new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',port:0,https:true,modules:files.map(path=>({type:'ESModule',path:resolve(path),contents:readFileSync(path,'utf8')})),modulesRoot:resolve('.'),compatibilityDate:'2026-07-30',d1Databases:{DB:randomUUID()},d1Persist:false,durableObjects:{ROOM_EVENTS:{className:'StationArenaRoomEvents',useSQLite:true}},durableObjectsPersist:false,serviceBindings:{ASSETS:async request=>{
 const pathname=new URL(request.url).pathname;
 let file=resolve(root,'.'+pathname);
 if(file!==root&&!file.startsWith(root+sep))return new MFResponse(null,{status:404});
 if(!existsSync(file)||!statSync(file).isFile())file=resolve(root,'index.html');
 return new MFResponse(readFileSync(file),{headers:{'Content-Type':mime[extname(file)]??'application/octet-stream'}})
}}}));
async function nav(page,name){if(name==='Αρένα'){const n=page.viewportSize().width<=760?'Πλοήγηση κινητού':'Κύρια πλοήγηση';await page.getByRole('navigation',{name:n,exact:true}).getByRole('button',{name,exact:false}).click()}else await page.getByRole('button',{name,exact:true}).click()}
try{
 const db=await mf.getD1Database('DB');
 for(const name of readdirSync('migrations').filter(x=>x.endsWith('.sql')).sort()){
  const sql=readFileSync('migrations/'+name,'utf8');
  await db.batch(migrationStatements(sql).map(x=>db.prepare(x)))
 }
 await db.batch(Array.from({length:6},(_,i)=>db.prepare('INSERT INTO questions VALUES(?,?,?,?,?,?,?,?,?)').bind('q'+i,'synthetic',1,JSON.stringify({el:'Synthetic '+i,en:'Synthetic '+i}),JSON.stringify([{id:'a',text:{el:'A',en:'A'}},{id:'b',text:{el:'B',en:'B'}}]),'a',JSON.stringify({el:'Synthetic',en:'Synthetic'}),'SYNTHETIC',1)));
 const origin=(await mf.ready).origin;
 for(const [name,engine] of [['chromium',chromium],['webkit',webkit]]){
  if(process.env.SA_BROWSER_ENGINE&&process.env.SA_BROWSER_ENGINE!==name)continue;
  const browser=await engine.launch({headless:true,...(name==='chromium'&&process.env.SA_CHROMIUM_PATH?{executablePath:process.env.SA_CHROMIUM_PATH,args:['--no-sandbox']}:{})});
  try{
   const pc=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:1440,height:900}}),qc=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:375,height:812}});
   const p=await pc.newPage(),q=await qc.newPage();const errors=[];const connections=[];let polling=0;
   for(const page of [p,q]){
    page.on('pageerror',e=>errors.push(String(e)));
    page.on('websocket',ws=>{if(ws.url().includes('/events'))connections.push(ws.url())});
    await page.goto(origin);await page.locator('#player-name').fill(page===p?'SyntheticHost':'SyntheticGuest');
    const prepare=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/register/prepare'&&r.request().method()==='POST');
    const login=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/login'&&r.request().method()==='POST');
    await page.getByRole('button',{name:'Δημιουργία νέου προφίλ',exact:true}).click();
    assert.equal((await prepare).ok(),true);
    assert.equal((await login).status(),200);
    await page.locator('.app-shell').waitFor();
    await nav(page,'Αρένα');
   }
   await nav(p,'Νέο δωμάτιο');await p.locator('.room-code').waitFor();const id=(await p.locator('.room-code').innerText()).trim();
   await p.getByRole('status').filter({hasText:'Ζωντανός συγχρονισμός'}).waitFor();
   await q.locator('#room-code').fill(id);await nav(q,'Συμμετοχή / επανασύνδεση');
   await q.getByRole('status').filter({hasText:'Ζωντανός συγχρονισμός'}).waitFor();
   await p.locator('.player-list').getByText('SyntheticGuest',{exact:true}).waitFor();
   for(const page of [p,q])page.on('request',r=>{if(r.method()==='GET'&&new URL(r.url()).pathname==='/api/rooms/'+id)polling++});
   await p.waitForTimeout(6000);assert.equal(polling,0,'Healthy websocket must not poll');
   await nav(p,'Έναρξη');await Promise.all([p.locator('.answers').waitFor(),q.locator('.answers').waitFor()]);
   for(const page of [p,q])await page.locator('.answers button').first().click();
   await Promise.all([nav(p,'Υποβολή'),nav(q,'Υποβολή')]);
   await Promise.all([p.getByRole('button',{name:'Καταχωρήθηκε',exact:true}).waitFor(),q.getByRole('button',{name:'Καταχωρήθηκε',exact:true}).waitFor()]);
   await p.locator('.player-list').getByText('✓',{exact:false}).first().waitFor();
   await qc.setOffline(true);
   await q.getByRole('status').filter({hasText:'Ανάκτηση συγχρονισμού'}).waitFor();
   await nav(p,'Επόμενος γύρος');await p.locator('.question-card .eyebrow').filter({hasText:'ΓΥΡΟΣ 2/5'}).waitFor();
   await qc.setOffline(false);
   await q.locator('.question-card .eyebrow').filter({hasText:'ΓΥΡΟΣ 2/5'}).waitFor({timeout:30000});
   await q.getByRole('status').filter({hasText:'Ζωντανός συγχρονισμός'}).waitFor();
   assert.ok(connections.length>=3);assert.equal(errors.length,0,errors.join('\n'));
   assert.ok(await q.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));
   assert.equal((await db.prepare('SELECT COUNT(*) n FROM attempts WHERE room_id=? AND round=1').bind(id).first()).n,2);
   console.log(JSON.stringify({result:'PASS',scenario:'production-realtime-browser',browser:name,healthyPollingGets:0,reconnect:'PASS',actualWebSockets:connections.length,mobileOverflow:false,pageErrors:errors.length,production:false}));
   await pc.close();await qc.close();
  }finally{await browser.close()}
 }
}finally{await mf.dispose()}
