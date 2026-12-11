import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {pathToFileURL} from 'node:url';
import {resolve,join} from 'node:path';
import {productionSmoke} from '../scripts/production-smoke.mjs';
const origin='https://station-arena-new.kostasfoskolakis19.workers.dev';
const host=new URL(origin).hostname;
const root=resolve(process.argv[2]);
const sha=b=>createHash('sha256').update(b).digest('hex');
const emit=(stage,data)=>console.log(JSON.stringify({scope:'LIVE_PRODUCTION_READ_ONLY',stage,...data}));
const agent='Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
let requests=0;
const read=async(url,options={})=>{
 assert.equal(new URL(url).origin,origin);
 assert.equal(options.method??'GET','GET');
 assert.ok(++requests<=32,'HTTP probe cap');
 const headers=new Headers(options.headers);headers.set('User-Agent',agent);headers.set('Accept-Encoding','identity');
 const r=await fetch(url,{...options,headers,redirect:'error',signal:AbortSignal.timeout(15000)});
 assert.notEqual(r.headers.get('cf-mitigated'),'challenge');
 return r;
};
const result=await productionSmoke({origin,expectedHost:host,fetcher:read});
emit('BASELINE_HTTP',result);
const walk=d=>readdirSync(d,{withFileTypes:true}).flatMap(x=>x.isDirectory()?walk(join(d,x.name)):[join(d,x.name)]);
let assets=0;
for(const f of walk(join(root,'assets'))){
 const rel=f.slice(join(root,'assets').length+1).replaceAll('\\','/');
 if(rel.split('/').some(x=>x.startsWith('.'))||['_headers','_redirects'].includes(rel))continue;
 const path=rel==='index.html'?'/':'/'+rel;
 const r=await read(origin+path);assert.equal(r.status,200,path);
 assert.equal(sha(Buffer.from(await r.arrayBuffer())),sha(readFileSync(f)),path);
 assets++;
}
assert.equal(assets,9);emit('ASSETS',{matched:assets,requests});
for(const p of ['/api/v8/arena-invitations','/api/v8/arena-invitations/room/'+'0'.repeat(24),'/api/v8/arena-invitations/events']){
 const r=await read(origin+p);assert.equal(r.status,401,p);assert.deepEqual(await r.json(),{error:'Sign in required'});
}
emit('INVITATION_AUTH_BOUNDARY',{anonymousDenied:3,requests});
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const browser=await chromium.launch({executablePath:process.env.SA_CHROMIUM_PATH,headless:true});
const contexts=[],faults=[],times=[];let network=0,blocked=0,peak=0,active=0;
try{
 for(let i=0;i<25;i++){
  const c=await browser.newContext({serviceWorkers:'block',viewport:i%2?{width:390,height:844}:{width:1440,height:900}});
  contexts.push(c);
  await c.route('**/*',async route=>{
   const r=route.request(),u=new URL(r.url());
   if(u.origin!==origin||r.method()!=='GET'||++network>450){blocked++;return route.abort();}
   return route.continue();
  });
 }
 await Promise.all(contexts.map(async(c,i)=>{
  const page=await c.newPage();page.on('pageerror',e=>faults.push({i,error:e.message.slice(0,200)}));
  const start=performance.now();active++;peak=Math.max(active,peak);
  const r=await page.goto(origin+'/',{waitUntil:'domcontentloaded',timeout:45000});
  assert.equal(r.status(),200);
  await page.locator('#player-name').waitFor({state:'visible',timeout:45000});
  assert.equal(await page.locator('#player-name').count(),1);
  times.push(Math.round(performance.now()-start));
  active--;
 }));
 assert.equal(times.length,25);assert.deepEqual(faults,[]);assert.equal(blocked,0);
 const ordered=[...times].sort((a,b)=>a-b);
 emit('BROWSER_PASS',{clients:25,peakConcurrentNavigations:peak,visibleEntryForms:25,browserErrors:faults.length,networkRequests:network,blockedRequests:blocked,p50Ms:ordered[12],p95Ms:ordered[23],maxMs:ordered[24],authenticated:false,production:true});
}finally{await browser.close()}
emit('PASS',{production:true,readOnly:true,assets,apiAndHttpProbes:requests,browserClients:25,productionMutations:0});
