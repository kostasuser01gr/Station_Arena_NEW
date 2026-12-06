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
import {v8Activity} from '../worker/v8-activity.mjs';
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
  const server=createServer(tls,async(req,res)=>{try{const r=new Request('https://'+req.headers.host+req.url,{method:req.method,headers:req.headers,...(req.method==='POST'?{body:Readable.toWeb(req),duplex:'half'}:{})});const result=(await v8Api(r,env))??(await v8Personal(r,env))??(await v8Team(r,env))??(await v8Legacy(r,env))??(await v8Activity(r,env))??await worker.fetch(r,env);res.writeHead(result.status,Object.fromEntries(result.headers));res.end(Buffer.from(await result.arrayBuffer()));}catch(e){res.writeHead(500);res.end('Test server failure');console.error(e)}});
  await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok)});
  return {db,server,roster,url:'https://127.0.0.1:'+server.address().port};
}
const widths=[320,375,390,430,768,1024,1440,1920];
async function noOverflow(page,label){
  const v=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));
  assert.ok(v.scroll<=v.width+1,label+' horizontal overflow '+JSON.stringify(v));
}
async function responsive(page,label){for(const width of widths){await page.setViewportSize({width,height:900});await noOverflow(page,label+' '+width)}}


async function apiCall(page,path,body){return page.evaluate(async({path,body})=>{const r=await fetch('/api/'+path,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:r.status,data:await r.json()}},{path,body})}
async function nav(page,name){const n=page.viewportSize().width<=760?'Mobile navigation':'Primary';const button=page.getByRole('navigation',{name:n,exact:true}).getByRole('button',{name,exact:true});await button.focus();await button.press('Enter');assert.equal(await button.getAttribute('aria-current'),'page');await page.waitForFunction(()=>document.activeElement?.classList.contains('route-content'))}
function contrast(a,b){const l=x=>{const rgb=x.replace('#','').match(/../g).map(z=>parseInt(z,16)/255).map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4);return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2]};return (Math.max(l(a),l(b))+.05)/(Math.min(l(a),l(b))+.05)}
for(const [name,engine] of [['chromium',chromium],['webkit',webkit]]){
 const b=await engine.launch({headless:true}),f=await fixture();const contexts=[],requests={api:0,assets:0,mutations:0};let leaked=false;const code=f.roster.issued[0].code,otherCode=f.roster.issued[1].code;
 try{
  const open=async()=>{const c=await b.newContext({ignoreHTTPSErrors:true,viewport:{width:1440,height:900},reducedMotion:'reduce'});contexts.push(c);const p=await c.newPage();p.setDefaultTimeout(20000);p.on('request',r=>{if(r.url().includes(code)||r.url().includes(otherCode))leaked=true;if(new URL(r.url()).pathname.startsWith('/api/')){requests.api++;if(r.method()==='POST')requests.mutations++}else requests.assets++});return p};
  const page=await open();await page.goto(f.url+'/#invite='+code);await page.locator('#player-name').waitFor();
  await page.waitForFunction(()=>location.hash==='');assert.equal(await page.locator('#activation-invitation').count(),0);
  assert.equal(await page.evaluate(()=>document.activeElement?.id),'player-name');
  await responsive(page,name+' private invitation');
  const recovery=page.locator('.entry-panel>.recovery-panel summary');await recovery.focus();await recovery.press('Enter');assert.equal(await recovery.evaluate(e=>e.parentElement.open),true);
  await page.locator('#recovery-code').focus();assert.equal(await page.evaluate(()=>document.activeElement?.id),'recovery-code');
  const widthsMatch=await page.evaluate(()=>Math.abs(document.querySelector('.entry-form').getBoundingClientRect().width-document.querySelector('.entry-panel>.recovery-panel').getBoundingClientRect().width)<1);assert.equal(widthsMatch,true);
  for(const theme of ['light','dark','oled','contrast']){
    const c=await page.evaluate(theme=>{document.documentElement.dataset.theme=theme;const s=getComputedStyle(document.documentElement);return {muted:s.getPropertyValue('--muted').trim(),surface:s.getPropertyValue('--surface').trim(),surface2:s.getPropertyValue('--surface-2').trim(),faint:s.getPropertyValue('--faint').trim(),text:s.getPropertyValue('--text').trim()}},theme);
    for(const key of ['muted','faint','text']){const expand=x=>x.length===4?'#'+[...x.slice(1)].map(z=>z+z).join(''):x;assert.ok(contrast(expand(c[key]),expand(c.surface))>=4.5,name+' contrast '+theme+' '+key)}
  }
  await recovery.press('Enter');await page.locator('#player-name').fill('Δοκιμή');await page.getByRole('button',{name:'Ενεργοποίηση προφίλ',exact:true}).press('Enter');await page.locator('.app-shell').waitFor();
  assert.equal(leaked,false);assert.equal(await page.evaluate(secret=>JSON.stringify({...localStorage,...sessionStorage}).includes(secret),code),false);
  await nav(page,'Προφίλ');await page.locator('.v8-activity').waitFor();
  await page.locator('#individual-target').fill('1');await page.getByRole('button',{name:'Νέα πρόκληση',exact:true}).click();
  await page.locator('.v8-activity').getByText('Ατομική πρόκληση',{exact:true}).waitFor();await responsive(page,name+' activity timeline');
  const pr=await apiCall(page,'practice/new',{operationId:crypto.randomUUID()});assert.equal(pr.status,200);await apiCall(page,'practice/answer',{id:pr.data.id,option:'a'}).then(x=>assert.equal(x.status,200));
  await page.locator('.v8-activity').getByRole('button',{name:'Ανανέωση',exact:true}).click();
  await page.locator('.v8-activity').getByText(/Ολοκληρωμένη/).first().waitFor();
  assert.equal((await apiCall(page,'v8/activity-history')).data.items.find(x=>x.kind==='individual_challenge').state,'completed');
  await nav(page,'Ομάδα');await page.locator('.v8-team-tabs').waitFor();await responsive(page,name+' team');
  const animation=await page.evaluate(()=>({motion:matchMedia('(prefers-reduced-motion: reduce)').matches,scroll:getComputedStyle(document.documentElement).scrollBehavior}));assert.equal(animation.motion,true);assert.equal(animation.scroll,'auto');
  await page.locator('.top-actions .avatar').click();await page.getByRole('heading',{name:'Προσωπικές προτιμήσεις',exact:true}).waitFor();
  await page.getByRole('button',{name:'Δημιουργία / αντικατάσταση',exact:true}).click();await page.locator('#issued-recovery').waitFor();const proof=await page.locator('#issued-recovery').inputValue();
  const other=await open();await other.goto(f.url);await other.locator('.recovery-panel summary').click();await other.locator('#recovery-code').fill(proof);await other.getByRole('button',{name:'Ανάκτηση',exact:true}).click();await other.locator('.app-shell').waitFor();
  const p=(await apiCall(page,'v8/preferences')).data;
  assert.equal((await apiCall(page,'v8/preferences',{operationId:crypto.randomUUID(),expectedRevision:p.revision,locale:'en',theme:p.theme,dailyGoal:12,avatar:p.avatar,shareContributions:p.shareContributions})).status,200);
  await other.bringToFront();await other.evaluate(()=>window.dispatchEvent(new Event('focus')));await other.getByRole('navigation',{name:'Primary',exact:true}).getByRole('button',{name:'My profile',exact:true}).waitFor();
  await other.locator('.top-actions .avatar').click();await other.getByLabel('Daily learning goal').waitFor();assert.equal(await other.getByLabel('Daily learning goal').inputValue(),'12');
  const current=(await apiCall(other,'me')).data.profile.id;const member=f.roster.issued[1].code;await other.goto(f.url+'/#invite='+member);await other.locator('.app-shell').waitFor();assert.equal((await apiCall(other,'me')).data.profile.id,current);await other.waitForFunction(()=>location.hash==='');
  assert.equal(leaked,false);
  console.log(JSON.stringify({result:'PASS',scenario:'v8-residual-browser',browser:name,fragmentPrivate:true,firstNameConfirmation:true,existingSessionPreserved:true,matchingFormWidths:true,keyboardFocus:true,navigationCurrent:true,contrastFourThemes:true,reducedMotion:true,activityTimeline:true,individualChallenge:true,crossDevicePreferenceRefresh:true,viewportWidths:widths,requests,production:false}));
 }finally{for(const c of contexts)await c.close();f.server.closeAllConnections();await new Promise(ok=>f.server.close(ok));f.db.close();await b.close()}
}
